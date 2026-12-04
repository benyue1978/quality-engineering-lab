import { healthCheck, healthMarkerId } from '@lab/database'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { buildApp } from './app.ts'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  throw new Error('DATABASE_URL is required')
}

const port = Number(process.env.PORT ?? '3000')
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535')
}

const pool = new pg.Pool({
  connectionString,
  connectionTimeoutMillis: 1_000,
  statement_timeout: 1_000,
  query_timeout: 1_250,
})
const database = drizzle(pool)

const app = buildApp({
  logger: true,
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

app.addHook('onClose', async () => {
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
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
} catch (error) {
  app.log.error(error, 'Could not start the API')
  process.exitCode = 1
  await shutdown()
}
