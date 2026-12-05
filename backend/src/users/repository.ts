import type { Pool, PoolClient } from 'pg'

export type UserRole = 'user' | 'admin'
export type UserStatus = 'active' | 'deactivated'

export interface ManagedUser {
  id: string
  email: string
  displayName: string
  role: UserRole
  status: UserStatus
  createdAt: Date
  updatedAt: Date
  deactivatedAt: Date | null
}

export interface NewManagedUser {
  email: string
  displayName: string
  passwordHash: string
  role: UserRole
}

export interface ManagedUserUpdate {
  email?: string
  displayName?: string
  role?: UserRole
}

export interface UserManagementRepository {
  list(): Promise<ManagedUser[]>
  findById(id: string): Promise<ManagedUser | null>
  create(input: NewManagedUser): Promise<ManagedUser>
  update(id: string, input: ManagedUserUpdate): Promise<ManagedUser | null>
  deactivate(id: string): Promise<ManagedUser | null>
  reactivate(id: string): Promise<ManagedUser | null>
}

export class UserConflictError extends Error {
  constructor() {
    super('User conflict')
    this.name = 'UserConflictError'
  }
}

interface UserRow {
  id: string
  email: string
  displayName: string
  role: UserRole
  createdAt: Date
  updatedAt: Date
  deactivatedAt: Date | null
}

const administratorLockNamespace = 0x51454c // "QEL", reserved for application advisory locks.
const activeAdministratorLockKey = 19

function mapUser(row: UserRow): ManagedUser {
  return {
    ...row,
    status: row.deactivatedAt === null ? 'active' : 'deactivated',
  }
}

function isUniqueViolation(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

async function readUser(client: PoolClient, id: string, lock = false) {
  const result = await client.query<UserRow>(
    `SELECT id::text AS id, email, display_name AS "displayName", role,
            created_at AS "createdAt", updated_at AS "updatedAt", deactivated_at AS "deactivatedAt"
     FROM app_user WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
    [id],
  )
  return result.rows[0] ?? null
}

export class PostgresUserManagementRepository implements UserManagementRepository {
  constructor(private readonly pool: Pick<Pool, 'query' | 'connect'>) {}

  async list() {
    const result = await this.pool.query<UserRow>(
      `SELECT id::text AS id, email, display_name AS "displayName", role,
              created_at AS "createdAt", updated_at AS "updatedAt", deactivated_at AS "deactivatedAt"
       FROM app_user ORDER BY email`,
    )
    return result.rows.map(mapUser)
  }

  async findById(id: string) {
    const result = await this.pool.query<UserRow>(
      `SELECT id::text AS id, email, display_name AS "displayName", role,
              created_at AS "createdAt", updated_at AS "updatedAt", deactivated_at AS "deactivatedAt"
       FROM app_user WHERE id = $1`,
      [id],
    )
    return result.rows[0] ? mapUser(result.rows[0]) : null
  }

  async create(input: NewManagedUser) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      try {
        if (input.role === 'admin') await this.lockAdministratorChanges(client)
        const result = await client.query<UserRow>(
          `INSERT INTO app_user (email, display_name, role, password_hash)
           VALUES ($1, $2, $3, $4)
           RETURNING id::text AS id, email, display_name AS "displayName", role,
                     created_at AS "createdAt", updated_at AS "updatedAt", deactivated_at AS "deactivatedAt"`,
          [input.email, input.displayName, input.role, input.passwordHash],
        )
        await client.query('COMMIT')
        return mapUser(result.rows[0])
      } catch (error) {
        await client.query('ROLLBACK')
        if (isUniqueViolation(error)) throw new UserConflictError()
        throw error
      }
    } finally {
      client.release()
    }
  }

  async update(id: string, input: ManagedUserUpdate) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      try {
        if (input.role !== undefined) await this.lockAdministratorChanges(client)
        const current = await readUser(client, id, true)
        if (!current) {
          await client.query('COMMIT')
          return null
        }
        if (input.role === 'user' && current.role === 'admin' && current.deactivatedAt === null) {
          const activeAdmins = await client.query<{ id: string }>(
            `SELECT id::text AS id FROM app_user WHERE role = 'admin' AND deactivated_at IS NULL`,
          )
          if (activeAdmins.rowCount === 1) throw new UserConflictError()
        }

        const values: unknown[] = [id]
        const assignments: string[] = []
        for (const [field, column] of [
          ['email', 'email'],
          ['displayName', 'display_name'],
          ['role', 'role'],
        ] as const) {
          const value = input[field]
          if (value !== undefined) {
            values.push(value)
            assignments.push(`${column} = $${values.length}`)
          }
        }
        if (assignments.length === 0) {
          await client.query('COMMIT')
          return mapUser(current)
        }
        const result = await client.query<UserRow>(
          `UPDATE app_user SET ${assignments.join(', ')} WHERE id = $1
           RETURNING id::text AS id, email, display_name AS "displayName", role,
                     created_at AS "createdAt", updated_at AS "updatedAt", deactivated_at AS "deactivatedAt"`,
          values,
        )
        await client.query('COMMIT')
        return mapUser(result.rows[0])
      } catch (error) {
        await client.query('ROLLBACK')
        if (isUniqueViolation(error)) throw new UserConflictError()
        throw error
      }
    } finally {
      client.release()
    }
  }

  async deactivate(id: string) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      try {
        await this.lockAdministratorChanges(client)
        const current = await readUser(client, id, true)
        if (!current) {
          await client.query('COMMIT')
          return null
        }
        if (current.role === 'admin' && current.deactivatedAt === null) {
          const activeAdmins = await client.query<{ id: string }>(
            `SELECT id::text AS id FROM app_user WHERE role = 'admin' AND deactivated_at IS NULL`,
          )
          if (activeAdmins.rowCount === 1) throw new UserConflictError()
        }
        if (current.deactivatedAt === null) {
          await client.query(
            'UPDATE app_user SET deactivated_at = clock_timestamp(), auth_version = auth_version + 1 WHERE id = $1',
            [id],
          )
        }
        await client.query(`DELETE FROM app_session WHERE session_data ->> 'userId' = $1`, [id])
        const updated = await readUser(client, id)
        await client.query('COMMIT')
        return updated ? mapUser(updated) : null
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    } finally {
      client.release()
    }
  }

  async reactivate(id: string) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      try {
        await this.lockAdministratorChanges(client)
        const result = await client.query<UserRow>(
          `UPDATE app_user SET deactivated_at = NULL
           WHERE id = $1 AND deactivated_at IS NOT NULL
           RETURNING id::text AS id, email, display_name AS "displayName", role,
                     created_at AS "createdAt", updated_at AS "updatedAt", deactivated_at AS "deactivatedAt"`,
          [id],
        )
        const user = result.rows[0] ?? await readUser(client, id)
        await client.query('COMMIT')
        return user ? mapUser(user) : null
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    } finally {
      client.release()
    }
  }

  private async lockAdministratorChanges(client: PoolClient) {
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [administratorLockNamespace, activeAdministratorLockKey])
    await client.query(
      `SELECT id FROM app_user WHERE role = 'admin' AND deactivated_at IS NULL ORDER BY id FOR UPDATE`,
    )
  }
}
