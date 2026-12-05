import { createHash } from 'node:crypto'
import type { Session as FastifySession } from 'fastify'
import type { Pool } from 'pg'

type SessionValue = FastifySession & {
  __fastifySessionMetadata?: { generation?: string }
}
type SessionCallback = (error?: Error) => void
type GetCallback = (error: Error | null, session?: FastifySession | null) => void

const defaultIdleTtlMs = 12 * 60 * 60 * 1000

function sessionKey(sessionStoreId: string) {
  return createHash('sha256').update(sessionStoreId).digest('hex')
}

function serializedSession(session: FastifySession) {
  const serialized = JSON.stringify(session)
  if (!serialized) throw new Error('Session serialization failed')
  return serialized
}

function generation(sessionStoreId: string, session: FastifySession) {
  return (session as SessionValue).__fastifySessionMetadata?.generation ?? sessionStoreId
}

function sessionExpiry(session: FastifySession, now: Date) {
  const cookie = session.cookie
  const candidate = cookie.expires ?? new Date(now.getTime() + (cookie.maxAge ?? defaultIdleTtlMs))
  const expiresAt = candidate instanceof Date ? candidate : new Date(candidate)
  if (Number.isNaN(expiresAt.getTime())) throw new Error('Session expiry is invalid')
  return expiresAt
}

function missingSessionError() {
  return Object.assign(new Error('Session missing or changed'), { code: 'ENOENT' })
}

export class PostgresSessionStore {
  constructor(
    private readonly pool: Pick<Pool, 'query'>,
    private readonly options: { now?: () => Date } = {},
  ) {}

  private now() {
    return (this.options.now ?? (() => new Date()))()
  }

  set(sessionStoreId: string, session: FastifySession, callback: SessionCallback) {
    void this.insert(sessionStoreId, session).then(
      () => callback(),
      (error: unknown) => callback(error instanceof Error ? error : new Error('Session store write failed')),
    )
  }

  private async insert(sessionStoreId: string, session: FastifySession) {
    const now = this.now()
    const expiresAt = sessionExpiry(session, now)
    if (expiresAt <= now) throw missingSessionError()
    const result = await this.pool.query(
      `INSERT INTO app_session (session_id_hash, session_data, generation, expires_at)
       VALUES ($1, $2::jsonb, $3, $4)
       ON CONFLICT (session_id_hash) DO NOTHING
       RETURNING session_id_hash`,
      [sessionKey(sessionStoreId), serializedSession(session), generation(sessionStoreId, session), expiresAt],
    )
    if (result.rowCount !== 1) throw new Error('Session identifier collision')
  }

  get(sessionStoreId: string, callback: GetCallback) {
    void this.select(sessionStoreId).then(
      (session) => callback(null, session),
      (error: unknown) => callback(error instanceof Error ? error : new Error('Session store read failed')),
    )
  }

  private async select(sessionStoreId: string) {
    const result = await this.pool.query<{ session_data: FastifySession }>(
      `SELECT session_data FROM app_session
       WHERE session_id_hash = $1 AND expires_at > $2`,
      [sessionKey(sessionStoreId), this.now()],
    )
    return result.rows[0]?.session_data ?? null
  }

  compareAndSet(
    sessionStoreId: string,
    expectedGeneration: string,
    session: FastifySession,
    callback: SessionCallback,
  ) {
    void this.replace(sessionStoreId, expectedGeneration, session).then(
      () => callback(),
      (error: unknown) => callback(error instanceof Error ? error : new Error('Session store update failed')),
    )
  }

  private async replace(sessionStoreId: string, expectedGeneration: string, session: FastifySession) {
    const now = this.now()
    const expiresAt = sessionExpiry(session, now)
    if (expiresAt <= now) throw missingSessionError()
    const result = await this.pool.query(
      `UPDATE app_session
       SET session_data = $3::jsonb, generation = $4, expires_at = $5
       WHERE session_id_hash = $1 AND generation = $2 AND expires_at > $6
       RETURNING session_id_hash`,
      [
        sessionKey(sessionStoreId),
        expectedGeneration,
        serializedSession(session),
        generation(sessionStoreId, session),
        expiresAt,
        now,
      ],
    )
    if (result.rowCount !== 1) throw missingSessionError()
  }

  destroy(sessionStoreId: string, callback: SessionCallback) {
    void this.pool.query('DELETE FROM app_session WHERE session_id_hash = $1', [sessionKey(sessionStoreId)]).then(
      () => callback(),
      (error: unknown) => callback(error instanceof Error ? error : new Error('Session store delete failed')),
    )
  }

  async pruneExpired(limit = 100) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) {
      throw new RangeError('Expired-session batch size must be between 1 and 1000')
    }
    const result = await this.pool.query(
      `WITH expired_sessions AS (
         SELECT session_id_hash FROM app_session
         WHERE expires_at <= $1
         ORDER BY expires_at
         LIMIT $2
         FOR UPDATE SKIP LOCKED
       )
       DELETE FROM app_session
       USING expired_sessions
       WHERE app_session.session_id_hash = expired_sessions.session_id_hash
       RETURNING app_session.session_id_hash`,
      [this.now(), limit],
    )
    return result.rowCount ?? 0
  }
}
