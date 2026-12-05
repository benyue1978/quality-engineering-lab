import { afterEach, describe, expect, it } from 'vitest'

type SessionStore = {
  set(id: string, session: Record<string, unknown>, callback: (error?: Error) => void): void
  get(id: string, callback: (error: Error | null, session?: Record<string, unknown> | null) => void): void
  compareAndSet(id: string, expectedGeneration: string, session: Record<string, unknown>, callback: (error?: Error) => void): void
  destroy(id: string, callback: (error?: Error) => void): void
  pruneExpired(limit?: number): Promise<number>
}

type StoredSession = { sessionData: Record<string, unknown>; generation: string; expiresAt: Date }

class FakePool {
  readonly rows = new Map<string, StoredSession>()
  failure: Error | undefined

  async query(statement: string, values: unknown[] = []) {
    if (this.failure) throw this.failure
    const sql = statement.replace(/\s+/g, ' ').trim().toLowerCase()

    if (sql.startsWith('insert into app_session')) {
      const [id, sessionData, generation, expiresAt] = values as [string, string, string, Date]
      if (this.rows.has(id)) return { rows: [], rowCount: 0 }
      this.rows.set(id, { sessionData: JSON.parse(sessionData) as Record<string, unknown>, generation, expiresAt: new Date(expiresAt) })
      return { rows: [{ session_id_hash: id }], rowCount: 1 }
    }

    if (sql.startsWith('select session_data from app_session')) {
      const [id, now] = values as [string, Date]
      const row = this.rows.get(id)
      return {
        rows: row && row.expiresAt > now ? [{ session_data: row.sessionData }] : [],
        rowCount: row && row.expiresAt > now ? 1 : 0,
      }
    }

    if (sql.startsWith('update app_session')) {
      const [id, expectedGeneration, sessionData, generation, expiresAt, now] = values as [string, string, string, string, Date, Date]
      const row = this.rows.get(id)
      if (!row || row.generation !== expectedGeneration || row.expiresAt <= now) return { rows: [], rowCount: 0 }
      this.rows.set(id, { sessionData: JSON.parse(sessionData) as Record<string, unknown>, generation, expiresAt: new Date(expiresAt) })
      return { rows: [{ session_id_hash: id }], rowCount: 1 }
    }

    if (sql.includes('expired_sessions')) {
      const [now, limit] = values as [Date, number]
      const expired = [...this.rows.entries()]
        .filter(([, row]) => row.expiresAt <= now)
        .sort(([, left], [, right]) => left.expiresAt.getTime() - right.expiresAt.getTime())
        .slice(0, limit)
      for (const [id] of expired) this.rows.delete(id)
      return { rows: expired.map(([id]) => ({ session_id_hash: id })), rowCount: expired.length }
    }

    if (sql.startsWith('delete from app_session')) {
      const [id] = values as [string]
      const deleted = this.rows.delete(id)
      return { rows: [], rowCount: Number(deleted) }
    }

    throw new Error(`Unexpected session-store query: ${sql}`)
  }
}

const storeModuleUrl = new URL('../src/session/postgres-session-store.ts', import.meta.url).href

async function loadStore(pool: FakePool, now: () => Date = () => new Date()) {
  const loaded = await import(storeModuleUrl).catch(() => null)
  expect(loaded).not.toBeNull()
  const Store = loaded?.PostgresSessionStore as new (pool: unknown, options?: { now?: () => Date }) => SessionStore
  return new Store(pool, { now })
}

function session(generation: string, expiresAt: Date, value = 'saved') {
  return {
    value,
    cookie: { expires: expiresAt, maxAge: expiresAt.getTime() - Date.now() },
    __fastifySessionMetadata: { generation },
  }
}

function set(store: SessionStore, id: string, value: Record<string, unknown>) {
  return new Promise<void>((resolve, reject) => store.set(id, value, (error) => error ? reject(error) : resolve()))
}

function get(store: SessionStore, id: string) {
  return new Promise<Record<string, unknown> | null | undefined>((resolve, reject) => {
    store.get(id, (error, value) => error ? reject(error) : resolve(value))
  })
}

function compareAndSet(store: SessionStore, id: string, expected: string, value: Record<string, unknown>) {
  return new Promise<void>((resolve, reject) => store.compareAndSet(id, expected, value, (error) => error ? reject(error) : resolve()))
}

function destroy(store: SessionStore, id: string) {
  return new Promise<void>((resolve, reject) => store.destroy(id, (error) => error ? reject(error) : resolve()))
}

describe('PostgreSQL session store', () => {
  let pool: FakePool | undefined

  afterEach(() => {
    pool = undefined
  })

  it('loads the project-owned PostgreSQL store', async () => {
    pool = new FakePool()
    await loadStore(pool)
  })

  it('hashes session IDs and persists session data with an expiry', async () => {
    pool = new FakePool()
    const now = new Date('2026-12-05T00:00:00Z')
    const store = await loadStore(pool, () => now)
    const opaqueId = 'opaque-cookie-session-id'
    await set(store, opaqueId, session('generation-1', new Date(now.getTime() + 60_000)))

    expect(pool.rows.size).toBe(1)
    const [storedId, stored] = [...pool.rows.entries()][0]
    expect(storedId).not.toBe(opaqueId)
    expect(storedId).toMatch(/^[a-f0-9]{64}$/)
    expect(stored.generation).toBe('generation-1')
    expect(await get(store, opaqueId)).toMatchObject({ value: 'saved' })
  })

  it('atomically replaces only the expected generation and never recreates a missing session', async () => {
    pool = new FakePool()
    const store = await loadStore(pool)
    const expiry = new Date(Date.now() + 60_000)
    const id = 'session-id'
    await set(store, id, session('generation-1', expiry, 'before'))

    const updates = await Promise.allSettled([
      compareAndSet(store, id, 'generation-1', session('generation-2', expiry, 'winner-a')),
      compareAndSet(store, id, 'generation-1', session('generation-3', expiry, 'winner-b')),
    ])
    expect(updates.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(updates.filter(({ status }) => status === 'rejected')).toHaveLength(1)
    const stored = await get(store, id)
    expect(stored?.value).toMatch(/^winner-/)

    await destroy(store, id)
    await expect(compareAndSet(store, id, 'generation-2', session('generation-4', expiry))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await get(store, id)).toBeNull()
  })

  it('rejects expired rows and deletes expired sessions in bounded batches', async () => {
    pool = new FakePool()
    let now = new Date('2026-12-05T00:00:00Z')
    const store = await loadStore(pool, () => now)
    await set(store, 'expired-a', session('a', new Date(now.getTime() + 1_000)))
    await set(store, 'expired-b', session('b', new Date(now.getTime() + 1_000)))
    await set(store, 'expired-c', session('c', new Date(now.getTime() + 1_000)))
    await set(store, 'active', session('active', new Date(now.getTime() + 60_000)))
    now = new Date(now.getTime() + 2_000)

    expect(await get(store, 'expired-a')).toBeNull()
    expect(await store.pruneExpired(2)).toBe(2)
    expect(await store.pruneExpired(2)).toBe(1)
    expect(await get(store, 'active')).toMatchObject({ value: 'saved' })
  })

  it('propagates PostgreSQL errors to the Fastify session plugin', async () => {
    pool = new FakePool()
    const store = await loadStore(pool)
    const failure = new Error('database unavailable')
    pool.failure = failure

    await expect(get(store, 'session-id')).rejects.toBe(failure)
    await expect(set(store, 'session-id', session('generation-1', new Date(Date.now() + 60_000)))).rejects.toBe(failure)
  })
})
