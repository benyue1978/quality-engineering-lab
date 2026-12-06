import { healthCheck, healthMarkerId } from '@lab/database'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { PostgresAuthUserRepository } from './auth/repository.ts'
import { buildApp } from './app.ts'
import { PostgresSessionStore } from './session/postgres-session-store.ts'
import { PostgresSetupRepository } from './setup/repository.ts'
import { PostgresUserManagementRepository } from './users/repository.ts'
import { PostgresCompanyRepository } from './companies/repository.ts'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  throw new Error('DATABASE_URL is required')
}

const port = Number(process.env.PORT ?? '3000')
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535')
}

const sessionSecret = process.env.SESSION_SECRET
if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must contain at least 32 characters')
}

const pool = new pg.Pool({
  connectionString,
  connectionTimeoutMillis: 1_000,
  statement_timeout: 1_000,
  query_timeout: 1_250,
})
const database = drizzle(pool)
const sessionStore = new PostgresSessionStore(pool)

const app = buildApp({
  logger: true,
  trustProxy: process.env.TRUST_PROXY === 'true',
  auth: {
    sessionSecret,
    sessionStore,
    users: new PostgresAuthUserRepository(pool),
    companies: new PostgresCompanyRepository(pool, sessionSecret),
    setup: new PostgresSetupRepository(pool),
    userManagement: new PostgresUserManagementRepository(pool),
  },
  async hasHealthMarker() {
    const marker = await database.select({ id: healthCheck.id })
      .from(healthCheck)
      .where(eq(healthCheck.id, healthMarkerId))
      .limit(1)
    return marker.length === 1
  },
})

pool.on('error', (error) => {
  app.log.warn({ errorType: error.name }, 'Idle database connection failed')
})

let sessionCleanupTimer: NodeJS.Timeout | undefined
app.addHook('onClose', async () => {
  if (sessionCleanupTimer) clearInterval(sessionCleanupTimer)
  await pool.end()
})

async function shutdown() {
  try {
    await app.close()
  } catch {
    app.log.error('Could not close the API cleanly')
    process.exitCode = 1
  }
}

try {
  await app.listen({ host: '0.0.0.0', port })
  sessionCleanupTimer = setInterval(() => {
    void sessionStore.pruneExpired().catch(() => {
      app.log.warn('Expired session cleanup failed')
    })
  }, 15 * 60 * 1000)
  sessionCleanupTimer.unref()
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
} catch (error) {
  app.log.error(error, 'Could not start the API')
  process.exitCode = 1
  await shutdown()
}
