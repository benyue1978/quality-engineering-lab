import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Client, Pool } from 'pg'
import { PostgresUserManagementRepository, UserConflictError } from '../src/users/repository.ts'

const run = promisify(execFile)
const describePostgres = process.env.TEST_DATABASE_URL ? describe : describe.skip

describePostgres('PostgreSQL user management transactions', () => {
  const databaseName = `lab_backend_users_${randomUUID().replaceAll('-', '')}`
  const baseUrl = process.env.TEST_DATABASE_URL
  let databaseUrl: URL | undefined
  const roleUrl = (name: string, password: string) => {
    if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required for PostgreSQL user management tests.')
    const url = new URL(databaseUrl)
    url.username = name
    url.password = password
    return url.toString()
  }
  const migrationScript = fileURLToPath(new URL('../../database/src/migrate.ts', import.meta.url))
  let admin: Client | undefined
  let target: Client | undefined
  let pool: Pool | undefined
  let databaseCreated = false
  let repository: PostgresUserManagementRepository

  beforeAll(async () => {
    if (!baseUrl) throw new Error('TEST_DATABASE_URL is required for PostgreSQL user management tests.')
    databaseUrl = new URL(baseUrl)
    databaseUrl.pathname = `/${databaseName}`
    admin = new Client({ connectionString: baseUrl, connectionTimeoutMillis: 3_000, statement_timeout: 10_000 })
    await admin.connect()
    await admin.query(`CREATE DATABASE ${databaseName}`)
    databaseCreated = true
    target = new Client({ connectionString: databaseUrl.toString(), connectionTimeoutMillis: 3_000, statement_timeout: 10_000 })
    await target.connect()
    await target.query(`REVOKE CREATE, TEMPORARY, CONNECT ON DATABASE ${databaseName} FROM PUBLIC`)
    await target.query(`GRANT CREATE, CONNECT ON DATABASE ${databaseName} TO lab_migrator`)
    await target.query(`GRANT CONNECT ON DATABASE ${databaseName} TO lab_runtime`)
    await target.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
    await target.query('GRANT CREATE ON SCHEMA public TO lab_migrator')
    await target.query('GRANT USAGE ON SCHEMA public TO lab_runtime')
    await run(process.execPath, [migrationScript], {
      env: { ...process.env, DATABASE_URL: roleUrl('lab_migrator', 'local-migrate') },
      timeout: 30_000,
    })
    pool = new Pool({ connectionString: databaseUrl.toString(), max: 4 })
    repository = new PostgresUserManagementRepository(pool)
  }, 60_000)

  afterAll(async () => {
    await pool?.end()
    await target?.end()
    if (databaseCreated && admin) {
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [databaseName])
      await admin.query(`DROP DATABASE ${databaseName}`)
    }
    await admin?.end()
  }, 30_000)

  beforeEach(async () => {
    await pool!.query('TRUNCATE contact, company, app_session, app_user')
  })

  async function createUser(role: 'user' | 'admin') {
    const email = `${role}-${randomUUID()}@example.test`
    const result = await pool!.query<{ id: string }>(
      `INSERT INTO app_user (email, display_name, role, password_hash)
       VALUES ($1, $2, $3, 'integration-test-hash') RETURNING id::text AS id`,
      [email, role === 'admin' ? 'Integration Administrator' : 'Integration User', role],
    )
    return result.rows[0].id
  }

  it('preserves one active administrator when two administrators are deactivated concurrently', async () => {
    const firstAdminId = await createUser('admin')
    const secondAdminId = await createUser('admin')

    const results = await Promise.allSettled([
      repository.deactivate(firstAdminId),
      repository.deactivate(secondAdminId),
    ])
    const successes = results.filter((result) => result.status === 'fulfilled' && result.value !== null)
    const conflicts = results.filter((result) => result.status === 'rejected' && result.reason instanceof UserConflictError)
    expect(successes).toHaveLength(1)
    expect(conflicts).toHaveLength(1)

    const activeAdmins = await pool!.query<{ count: number }>(
      `SELECT count(*)::integer AS count FROM app_user WHERE role = 'admin' AND deactivated_at IS NULL`,
    )
    expect(activeAdmins.rows[0].count).toBe(1)
  })

  it('preserves one active administrator across concurrent deactivation and demotion', async () => {
    const firstAdminId = await createUser('admin')
    const secondAdminId = await createUser('admin')

    const results = await Promise.allSettled([
      repository.deactivate(firstAdminId),
      repository.update(secondAdminId, { role: 'user' }),
    ])
    const activeAdmins = await pool!.query<{ count: number }>(
      `SELECT count(*)::integer AS count FROM app_user WHERE role = 'admin' AND deactivated_at IS NULL`,
    )
    expect(activeAdmins.rows[0].count).toBe(1)

    const successes = results.filter((result) => result.status === 'fulfilled' && result.value !== null)
    const conflicts = results.filter((result) => result.status === 'rejected' && result.reason instanceof UserConflictError)
    expect(successes).toHaveLength(1)
    expect(conflicts).toHaveLength(1)
  })

  it('advances the authentication version on deactivation and keeps it after reactivation', async () => {
    const userId = await createUser('user')
    const initial = await pool!.query<{ authVersion: number }>(
      'SELECT auth_version AS "authVersion" FROM app_user WHERE id = $1',
      [userId],
    )
    expect(initial.rows[0].authVersion).toBe(0)

    await repository.deactivate(userId)
    const deactivated = await pool!.query<{ authVersion: number }>(
      'SELECT auth_version AS "authVersion" FROM app_user WHERE id = $1',
      [userId],
    )
    expect(deactivated.rows[0].authVersion).toBe(1)

    await repository.reactivate(userId)
    const reactivated = await pool!.query<{ authVersion: number }>(
      'SELECT auth_version AS "authVersion" FROM app_user WHERE id = $1',
      [userId],
    )
    expect(reactivated.rows[0].authVersion).toBe(1)
  })

  it('rolls back deactivation and session revocation when deleting sessions fails', async () => {
    const adminId = await createUser('admin')
    const userId = await createUser('user')
    const sessionId = randomBytes(32).toString('hex')
    await pool!.query(
      `INSERT INTO app_session (session_id_hash, session_data, generation, expires_at)
       VALUES ($1, $2::jsonb, 'integration', now() + interval '1 hour')`,
      [sessionId, JSON.stringify({ userId })],
    )
    await pool!.query(`
      CREATE FUNCTION public.reject_app_session_delete_for_test() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'test session deletion failure' USING ERRCODE = 'P0001';
      END;
      $$
    `)
    await pool!.query(`
      CREATE TRIGGER reject_app_session_delete_for_test
      BEFORE DELETE ON public.app_session
      FOR EACH ROW EXECUTE FUNCTION public.reject_app_session_delete_for_test()
    `)

    try {
      await expect(repository.deactivate(userId)).rejects.toMatchObject({ code: 'P0001' })
      const user = await pool!.query<{ deactivatedAt: Date | null }>(
        `SELECT deactivated_at AS "deactivatedAt" FROM app_user WHERE id = $1`,
        [userId],
      )
      const sessions = await pool!.query<{ count: number }>(
        `SELECT count(*)::integer AS count FROM app_session WHERE session_id_hash = $1`,
        [sessionId],
      )
      expect(user.rows[0].deactivatedAt).toBeNull()
      expect(sessions.rows[0].count).toBe(1)
      expect(await repository.findById(adminId)).not.toBeNull()
    } finally {
      await pool!.query('DROP TRIGGER reject_app_session_delete_for_test ON public.app_session')
      await pool!.query('DROP FUNCTION public.reject_app_session_delete_for_test()')
    }
  })
})
