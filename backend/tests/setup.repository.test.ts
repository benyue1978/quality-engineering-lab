import type { Pool, PoolClient } from 'pg'
import { expect, it } from 'vitest'
import { PostgresSetupRepository } from '../src/setup/repository.ts'

const input = {
  email: 'first-admin@example.test',
  displayName: 'First Administrator',
  passwordHash: 'test-hash',
}

it('discards a PostgreSQL client when setup rollback fails', async () => {
  const failedInsert = new Error('insert failed')
  const releasedErrors: (Error | undefined)[] = []
  const client = {
    async query(sql: string) {
      if (sql === "SELECT EXISTS (SELECT 1 FROM app_user WHERE role = 'admin') AS exists") {
        return { rows: [{ exists: false }] }
      }
      if (sql.startsWith('INSERT INTO app_user')) throw failedInsert
      if (sql === 'ROLLBACK') throw new Error('rollback failed')
      return { rows: [] }
    },
    release(error?: Error) { releasedErrors.push(error) },
  } as unknown as PoolClient
  const pool = { connect: async () => client } as unknown as Pick<Pool, 'query' | 'connect'>
  const repository = new PostgresSetupRepository(pool)

  const thrown = await repository.createFirstAdministrator(input).then(() => null, (error: unknown) => error)
  expect(thrown === failedInsert, 'the original database failure is preserved').toBe(true)
  expect(releasedErrors.length === 1 && releasedErrors[0] instanceof Error, 'the broken client is discarded').toBe(true)
})

it('cleans up and discards the client when BEGIN was sent but its acknowledgment fails', async () => {
  const failedBegin = new Error('begin timed out')
  const statements: string[] = []
  const releasedErrors: (Error | undefined)[] = []
  const client = {
    async query(sql: string) {
      statements.push(sql)
      if (sql.startsWith('BEGIN')) throw failedBegin
      if (sql === 'ROLLBACK') throw new Error('rollback failed')
      return { rows: [] }
    },
    release(error?: Error) { releasedErrors.push(error) },
  } as unknown as PoolClient
  const pool = { connect: async () => client } as unknown as Pick<Pool, 'query' | 'connect'>
  const repository = new PostgresSetupRepository(pool)

  const thrown = await repository.createFirstAdministrator(input).then(() => null, (error: unknown) => error)
  expect(thrown === failedBegin, 'the original BEGIN failure is preserved').toBe(true)
  expect(statements.includes('ROLLBACK'), 'rollback is attempted after an unacknowledged BEGIN').toBe(true)
  expect(releasedErrors.length === 1 && releasedErrors[0] instanceof Error, 'an uncertain client is discarded').toBe(true)
})

it('starts at read committed and takes the advisory lock before checking for admins', async () => {
  const statements: string[] = []
  const client = {
    async query(sql: string) {
      statements.push(sql)
      if (sql === "SELECT EXISTS (SELECT 1 FROM app_user WHERE role = 'admin') AS exists") {
        return { rows: [{ exists: true }] }
      }
      return { rows: [] }
    },
    release() {},
  } as unknown as PoolClient
  const pool = { connect: async () => client } as unknown as Pick<Pool, 'query' | 'connect'>
  const repository = new PostgresSetupRepository(pool)

  await repository.createFirstAdministrator(input)
  expect(statements[0] === 'BEGIN ISOLATION LEVEL READ COMMITTED', 'the post-lock check can observe committed winners').toBe(true)
  expect(statements[1]?.startsWith('SELECT pg_advisory_xact_lock('), 'the lock precedes the administrator check').toBe(true)
  expect(statements[2]?.startsWith('SELECT EXISTS'), 'administrator state is checked after locking').toBe(true)
})
