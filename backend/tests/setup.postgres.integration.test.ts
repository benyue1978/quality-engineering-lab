import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import argon2 from 'argon2'
import { Client } from 'pg'
import { expect, it } from 'vitest'

const run = promisify(execFile)
const testDatabaseUrl = process.env.TEST_DATABASE_URL
const migrationScript = fileURLToPath(new URL('../../database/src/migrate.ts', import.meta.url))
const serverScript = fileURLToPath(new URL('../src/server.ts', import.meta.url))

function roleUrl(databaseUrl: URL, username: string, password: string) {
  const url = new URL(databaseUrl)
  url.searchParams.delete('user')
  url.searchParams.delete('password')
  url.username = username
  url.password = password
  return url.toString()
}

async function availablePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  try {
    await once(socket, 'listening')
    const address = socket.address()
    if (!address || typeof address === 'string') throw new Error('Could not reserve a local API port')
    return address.port
  } finally {
    await new Promise<void>((resolve) => socket.close(() => resolve()))
  }
}

async function stopServer(server?: ChildProcess) {
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return
  const exited = once(server, 'exit')
  const forceKill = setTimeout(() => server.kill('SIGKILL'), 2_000)
  try {
    server.kill('SIGTERM')
    await exited
  } finally {
    clearTimeout(forceKill)
  }
}

async function waitForHealth(server: ChildProcess, baseUrl: string) {
  const listenLog = `"msg":"Server listening at ${baseUrl}"`
  let logTail = ''
  let listening = false
  server.stdout?.on('data', (chunk: Buffer) => {
    if (listening) return
    logTail += chunk.toString()
    listening = logTail.includes(listenLog)
    logTail = logTail.slice(-listenLog.length)
  })
  await once(server, 'spawn')

  const deadline = Date.now() + 10_000
  while (Date.now() < deadline && server.exitCode === null && server.signalCode === null) {
    if (listening) {
      const healthy = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(500) })
        .then(async (response) => response.ok && (await response.json()).status === 'healthy')
        .catch(() => false)
      if (healthy) return
    }
    await sleep(100)
  }
  const stage = listening ? 'become healthy' : 'report that it was listening'
  throw new Error(`Test backend did not ${stage} (exit code ${server.exitCode}, signal ${server.signalCode})`)
}

function sessionCookie(response: Response) {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('sessionId='))
  if (!cookie) throw new Error('Response did not establish a session cookie')
  return cookie.split(';', 1)[0]
}

async function responseJson(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => { throw new Error('Expected a JSON response from the backend') })
}

async function setupClient(baseUrl: string, email: string) {
  const csrf = await fetch(`${baseUrl}/api/auth/csrf`, { signal: AbortSignal.timeout(5_000) })
  expect(csrf.status).toBe(200)
  const { token } = await responseJson(csrf)
  if (typeof token !== 'string' || token.length === 0) throw new Error('Expected a CSRF token')
  const cookie = sessionCookie(csrf)
  const payload = { email, displayName: 'Setup Administrator', password: randomBytes(24).toString('base64url') }

  return {
    email, cookie,
    createAdmin() {
      return fetch(`${baseUrl}/api/setup/admin`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': token, 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5_000),
      })
    },
  }
}

it.skipIf(!testDatabaseUrl)('creates one administrator for two concurrent setup requests and preserves the legacy user', async () => {
  const adminUrl = new URL(testDatabaseUrl!)
  const databaseName = `lab_setup_test_${randomUUID().replaceAll('-', '')}`
  const databaseUrl = new URL(adminUrl)
  databaseUrl.pathname = `/${databaseName}`
  const clientOptions = { connectionTimeoutMillis: 3_000, statement_timeout: 10_000 }
  const admin = new Client({ ...clientOptions, connectionString: adminUrl.toString() })
  let databaseCreated = false
  let target: Client | undefined
  let server: ChildProcess | undefined

  try {
    await admin.connect()
    await admin.query(`CREATE DATABASE ${databaseName}`)
    databaseCreated = true
    await admin.query(`ALTER DATABASE ${databaseName} SET default_transaction_isolation = 'repeatable read'`)
    target = new Client({ ...clientOptions, connectionString: databaseUrl.toString() })
    await target.connect()
    await target.query(`REVOKE CREATE, TEMPORARY, CONNECT ON DATABASE ${databaseName} FROM PUBLIC`)
    await target.query(`GRANT CREATE, CONNECT ON DATABASE ${databaseName} TO lab_migrator`)
    await target.query(`GRANT CONNECT ON DATABASE ${databaseName} TO lab_runtime`)
    await target.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
    await target.query('GRANT USAGE, CREATE ON SCHEMA public TO lab_migrator')
    await target.query('GRANT USAGE ON SCHEMA public TO lab_runtime')
    await run(process.execPath, [migrationScript], {
      env: { DATABASE_URL: roleUrl(databaseUrl, 'lab_migrator', 'local-migrate') },
      timeout: 25_000,
    })
    const migrationOwner = await target.query(
      "SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'app_user'",
    )
    expect(migrationOwner.rows).toEqual([{ tableowner: 'lab_migrator' }])

    const legacy = {
      id: randomUUID(),
      email: 'legacy-user@example.test',
      passwordHash: await argon2.hash(randomBytes(24).toString('base64url'), { type: argon2.argon2id }),
      role: 'user',
    }
    // PostgreSQL's JSON representation preserves the precision of the timestamp fields.
    const legacyBefore = await target.query<{ account: string }>(
      `INSERT INTO app_user (id, email, display_name, password_hash, role)
       VALUES ($1, $2, $3, $4, $5) RETURNING to_jsonb(app_user)::text AS account`,
      [legacy.id, legacy.email, 'Legacy User', legacy.passwordHash, legacy.role],
    )
    expect(legacyBefore.rows.length).toBe(1)

    const port = await availablePort()
    const baseUrl = `http://127.0.0.1:${port}`
    server = spawn(process.execPath, ['--experimental-transform-types', serverScript], {
      env: {
        DATABASE_URL: roleUrl(databaseUrl, 'lab_runtime', 'local-runtime'),
        PORT: String(port),
        SESSION_SECRET: randomBytes(32).toString('base64url'),
        TRUST_PROXY: 'false',
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    await waitForHealth(server, baseUrl)

    const legacyEmailClient = await setupClient(baseUrl, legacy.email)
    const legacyEmailConflict = await legacyEmailClient.createAdmin()
    expect(legacyEmailConflict.status).toBe(400)
    const conflictBody = await responseJson(legacyEmailConflict)
    expect(
      Object.keys(conflictBody).length === 1 && conflictBody.error === 'Invalid administrator details' &&
      !JSON.stringify(conflictBody).includes(legacy.email) && !JSON.stringify(conflictBody).includes('$argon2'),
      'the legacy-email conflict does not reveal account details',
    ).toBe(true)
    const stillRequired = await fetch(`${baseUrl}/api/setup/status`, { signal: AbortSignal.timeout(5_000) })
    expect(stillRequired.status).toBe(200)
    expect((await responseJson(stillRequired)).required === true, 'a legacy email conflict keeps setup available').toBe(true)

    const clients = await Promise.all([
      setupClient(baseUrl, 'first-candidate@example.test'),
      setupClient(baseUrl, 'second-candidate@example.test'),
    ])
    expect(clients[0].cookie !== clients[1].cookie, 'the CSRF sessions are distinct').toBe(true)
    const responses = await Promise.all(clients.map((client) => client.createAdmin()))
    expect(responses.map((response) => response.status).sort((left, right) => left - right)).toEqual([201, 409])

    const winnerIndex = responses.findIndex((response) => response.status === 201)
    const response = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { cookie: sessionCookie(responses[winnerIndex]) },
      signal: AbortSignal.timeout(5_000),
    })
    expect(response.status).toBe(200)
    const { user } = await responseJson(response) as { user?: { id: unknown; email: unknown; role: unknown } }
    const id = user?.id
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
    expect(typeof id === 'string' && uuid.test(id), 'the winning session identifies a UUID').toBe(true)
    expect(user?.email === clients[winnerIndex].email, 'the winning session identifies the winning candidate').toBe(true)
    expect(user?.role === 'admin', 'the winning session has the administrator role').toBe(true)

    const deactivation = await target.query(
      "UPDATE app_user SET deactivated_at = now() WHERE id = $1 AND role = 'admin' AND deactivated_at IS NULL",
      [id],
    )
    expect(deactivation.rowCount).toBe(1)
    const status = await fetch(`${baseUrl}/api/setup/status`, { signal: AbortSignal.timeout(5_000) })
    expect(status.status).toBe(200)
    const setupStatus = await responseJson(status)
    expect(Object.keys(setupStatus)).toEqual(['required'])
    expect(setupStatus.required === false, 'setup stays closed after administrator deactivation').toBe(true)
    const laterClient = await setupClient(baseUrl, 'later-candidate@example.test')
    expect((await laterClient.createAdmin()).status).toBe(409)

    const admins = await target.query<{ id: string; email: string }>(
      "SELECT id::text AS id, email FROM app_user WHERE role = 'admin'",
    )
    expect(admins.rows.length).toBe(1)
    const [administrator] = admins.rows
    expect(administrator.id === id && administrator.email === clients[winnerIndex].email, 'the only administrator won the race').toBe(true)

    const legacyAfter = await target.query<{ account: string }>(
      'SELECT to_jsonb(app_user)::text AS account FROM app_user WHERE id = $1',
      [legacy.id],
    )
    const legacyIsUnchanged = legacyAfter.rows.length === 1 && legacyAfter.rows[0].account === legacyBefore.rows[0].account
    expect(legacyIsUnchanged, 'every legacy user field is unchanged').toBe(true)
  } finally {
    try {
      await Promise.all([stopServer(server), target?.end()])
    } finally {
      try {
        if (databaseCreated) await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`)
      } finally {
        await admin.end()
      }
    }
  }
}, 60_000)
