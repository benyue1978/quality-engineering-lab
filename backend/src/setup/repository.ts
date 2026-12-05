import type { Pool, PoolClient } from 'pg'
import type { AuthUser } from '../auth/repository.ts'

export interface FirstAdministratorInput {
  email: string
  displayName: string
  passwordHash: string
}

export interface SetupRepository {
  hasAdministrator(): Promise<boolean>
  createFirstAdministrator(input: FirstAdministratorInput): Promise<AuthUser | null>
}

const setupLockNamespace = 0x51454c // "QEL", reserved for application setup locks.
const firstAdministratorLockKey = 18

function isUniqueViolation(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

async function administratorExists(client: Pick<PoolClient, 'query'>) {
  const result = await client.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM app_user WHERE role = 'admin') AS exists",
  )
  return result.rows[0]?.exists === true
}

export class PostgresSetupRepository implements SetupRepository {
  constructor(private readonly pool: Pick<Pool, 'query' | 'connect'>) {}

  async hasAdministrator() {
    const result = await this.pool.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM app_user WHERE role = 'admin') AS exists",
    )
    return result.rows[0]?.exists === true
  }

  async createFirstAdministrator(input: FirstAdministratorInput) {
    const client = await this.pool.connect()
    let transactionStarted = false
    let releaseError: Error | undefined

    try {
      transactionStarted = true
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      await client.query('SELECT pg_advisory_xact_lock($1, $2)', [setupLockNamespace, firstAdministratorLockKey])

      if (await administratorExists(client)) {
        await client.query('ROLLBACK')
        transactionStarted = false
        return null
      }

      let created: AuthUser
      try {
        const result = await client.query<AuthUser>(
          `INSERT INTO app_user (email, display_name, password_hash, role)
           VALUES ($1, $2, $3, 'admin')
           RETURNING id::text AS id, email, display_name AS "displayName", role,
                     password_hash AS "passwordHash", auth_version AS "authVersion"`,
          [input.email, input.displayName, input.passwordHash],
        )
        created = result.rows[0]
        if (!created) throw new Error('First administrator insert returned no row')
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        await client.query('ROLLBACK')
        transactionStarted = false
        return null
      }

      await client.query('COMMIT')
      transactionStarted = false
      return created
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK')
        } catch {
          releaseError = new Error('Setup transaction rollback failed')
        }
      }
      throw error
    } finally {
      client.release(releaseError)
    }
  }
}
