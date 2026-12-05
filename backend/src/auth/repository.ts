import type { Pool } from 'pg'

export interface AuthUser {
  id: string
  email: string
  passwordHash: string
}

export interface AuthUserRepository {
  findByEmail(email: string): Promise<AuthUser | null>
  findById(id: string): Promise<AuthUser | null>
}

export class PostgresAuthUserRepository implements AuthUserRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async findByEmail(email: string) {
    const result = await this.pool.query<AuthUser>(
      `SELECT id::text AS id, email, password_hash AS "passwordHash"
       FROM app_user WHERE email = $1 LIMIT 1`,
      [email],
    )
    return result.rows[0] ?? null
  }

  async findById(id: string) {
    const result = await this.pool.query<AuthUser>(
      `SELECT id::text AS id, email, password_hash AS "passwordHash"
       FROM app_user WHERE id = $1 LIMIT 1`,
      [id],
    )
    return result.rows[0] ?? null
  }
}
