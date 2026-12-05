import { randomBytes, randomUUID } from 'node:crypto'
import type { OutgoingHttpHeaders } from 'node:http'
import type { FastifyInstance, Session } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.ts'
import type { AuthUser } from '../src/auth/repository.ts'
import type { SessionStore } from '../src/auth/routes.ts'

type StoredUser = AuthUser & { deactivatedAt: Date | null }
type SessionValue = Session & { __fastifySessionMetadata?: { generation?: string } }

function copySession(value: Session): Session {
  return JSON.parse(JSON.stringify(value)) as Session
}

class TestSessionStore implements SessionStore {
  private readonly sessions = new Map<string, SessionValue>()

  set(id: string, value: Session, callback: (error?: Error) => void) {
    this.sessions.set(id, copySession(value))
    callback()
  }

  get(id: string, callback: (error: Error | null, session: Session | null) => void) {
    const session = this.sessions.get(id)
    callback(null, session ? copySession(session) : null)
  }

  compareAndSet(id: string, generation: string, value: Session, callback: (error?: Error) => void) {
    const current = this.sessions.get(id)
    if (!current || (current.__fastifySessionMetadata?.generation ?? id) !== generation) {
      callback(Object.assign(new Error('Session missing or changed'), { code: 'ENOENT' }))
      return
    }
    this.set(id, value, callback)
  }

  destroy(id: string, callback: (error?: Error) => void) {
    this.sessions.delete(id)
    callback()
  }
}

function cookieValue(response: { headers: OutgoingHttpHeaders }) {
  const header = response.headers['set-cookie']
  const first = Array.isArray(header) ? header[0] : header
  if (!first) throw new Error('Expected a session cookie')
  return first.split(';', 1)[0]
}

function responseJson(response: { json(): Record<string, unknown> }): Record<string, unknown> {
  try {
    return response.json()
  } catch {
    throw new Error('Expected a JSON response from the backend')
  }
}

const publicUserFields = ['displayName', 'email', 'id', 'role']

function responseUser(response: { json(): Record<string, unknown> }) {
  const body = responseJson(response)
  expect(Object.keys(body)).toEqual(['user'])
  const user = body.user as Record<string, unknown>
  expect(Object.keys(user ?? {}).sort()).toEqual(publicUserFields)
  return user
}

function jsonContent(schema: object) {
  return { content: { 'application/json': { schema } } }
}

describe('first-run setup routes', () => {
  let app: FastifyInstance
  let records: StoredUser[]
  const setupInput = {
    email: 'first-admin@example.test',
    displayName: 'First Administrator',
    password: randomBytes(24).toString('base64url'),
  }

  beforeEach(async () => {
    records = []
    const setup = {
      async hasAdministrator() {
        return records.some((user) => user.role === 'admin')
      },
      async createFirstAdministrator(input: Pick<AuthUser, 'email' | 'displayName' | 'passwordHash'>) {
        if (records.some((user) => user.role === 'admin' || user.email === input.email)) return null
        const user: StoredUser = { ...input, id: randomUUID(), role: 'admin', deactivatedAt: null, authVersion: 0 }
        records.push(user)
        return user
      },
    }
    const users = {
      async findByEmail(email: string) {
        return records.find((user) => user.email === email && user.deactivatedAt === null) ?? null
      },
      async findById(id: string) {
        return records.find((user) => user.id === id && user.deactivatedAt === null) ?? null
      },
    }
    app = buildApp({
      hasHealthMarker: async () => true,
      auth: { sessionSecret: randomBytes(32).toString('base64'), sessionStore: new TestSessionStore(), users, setup },
    } as Parameters<typeof buildApp>[0])
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  function existingUser(role: AuthUser['role'], deactivatedAt: Date | null = null): StoredUser {
    return {
      id: randomUUID(), email: 'existing-user@example.test', displayName: 'Existing User',
      role, passwordHash: 'unused-fixture-hash', deactivatedAt, authVersion: 0,
    }
  }

  async function csrf() {
    const response = await app.inject('/api/auth/csrf')
    expect(response.statusCode).toBe(200)
    const { token } = responseJson(response)
    if (typeof token !== 'string' || token.length === 0) throw new Error('Expected a CSRF token')
    return { cookie: cookieValue(response), token }
  }

  function createAdmin(
    { cookie, token }: { cookie: string; token?: string },
    payload = setupInput,
    { site = 'same-origin', remoteAddress }: { site?: string; remoteAddress?: string } = {},
  ) {
    return app.inject({
      method: 'POST',
      url: '/api/setup/admin',
      headers: { cookie, 'sec-fetch-site': site, ...(token === undefined ? {} : { 'x-csrf-token': token }) },
      payload,
      remoteAddress,
    })
  }

  async function expectSetupStatus(required: boolean) {
    const response = await app.inject('/api/setup/status')
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    const body = responseJson(response)
    expect(Object.keys(body)).toEqual(['required'])
    expect(body.required === required, 'the setup requirement matches account state').toBe(true)
  }

  it('reports setup is required when there are no administrators', async () => {
    records.push(existingUser('user'))
    await expectSetupStatus(true)
  })

  it('limits repeated setup-status reads by client IP', async () => {
    const remoteAddress = '192.0.2.20'
    for (let request = 0; request < 60; request += 1) {
      const response = await app.inject({ url: '/api/setup/status', remoteAddress })
      expect(response.statusCode).toBe(200)
    }

    const limited = await app.inject({ url: '/api/setup/status', remoteAddress })
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['cache-control']).toBe('no-store')
    expect(responseJson(limited).error).toBe('Too many setup attempts. Try again later.')

    const otherIp = await app.inject({ url: '/api/setup/status', remoteAddress: '192.0.2.21' })
    expect(otherIp.statusCode).toBe(200)
  })

  it.each([
    ['active', null],
    ['deactivated', new Date('2026-01-01T00:00:00Z')],
  ])('reports setup is closed when an %s administrator exists', async (_status, deactivatedAt) => {
    records.push(existingUser('admin', deactivatedAt))
    await expectSetupStatus(false)
  })

  it('rejects a setup request without a CSRF token', async () => {
    const { cookie } = await csrf()
    const response = await createAdmin({ cookie })
    expect(response.statusCode).toBe(403)
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it('rejects JSON values that are not strings instead of relying on AJV coercion', async () => {
    const response = await createAdmin(await csrf(), {
      ...setupInput,
      displayName: ['First Administrator'],
    } as unknown as typeof setupInput)
    expect(response.statusCode).toBe(400)
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it('rejects cross-site setup even with a valid CSRF token', async () => {
    const response = await createAdmin(await csrf(), setupInput, { site: 'cross-site' })
    expect(response.statusCode).toBe(403)
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it.each([
    ['email', 'invalid-email'],
    ['displayName', '   '],
    ['password', 'too-short'],
  ])('rejects an invalid %s', async (field, value) => {
    const response = await createAdmin(await csrf(), { ...setupInput, [field]: value })
    expect(response.statusCode).toBe(400)
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it('returns the same generic conflict regardless of whether the email is already registered', async () => {
    const admin = existingUser('admin')
    records.push(admin)
    const unusedEmail = await createAdmin(await csrf())
    expect(unusedEmail.statusCode).toBe(409)
    expect(unusedEmail.headers['cache-control']).toBe('no-store')
    const registeredEmail = await createAdmin(await csrf(), { ...setupInput, email: admin.email })
    expect(registeredEmail.statusCode).toBe(409)
    expect(registeredEmail.headers['cache-control']).toBe('no-store')
    const registered = responseJson(registeredEmail)
    const unused = responseJson(unusedEmail)
    expect(Object.keys(registered)).toEqual(['error'])
    expect(Object.keys(unused)).toEqual(['error'])
    expect(typeof unused.error === 'string' && unused.error.length > 0).toBe(true)
    expect(registered.error === unused.error, 'both requests return the same conflict message').toBe(true)
    const accountDetails = [admin.id, admin.email, admin.displayName, admin.passwordHash, setupInput.email, setupInput.password]
    expect(accountDetails.some((detail) => unusedEmail.body.includes(detail)), 'the conflict excludes account details').toBe(false)
  })

  it('keeps setup open after a legacy email conflict and accepts a different email', async () => {
    const legacy = existingUser('user')
    records.push(legacy)

    const conflict = await createAdmin(await csrf(), { ...setupInput, email: legacy.email })
    expect(conflict.statusCode).toBe(400)
    const conflictBody = responseJson(conflict)
    expect(Object.keys(conflictBody)).toEqual(['error'])
    expect(
      typeof conflictBody.error === 'string' && conflictBody.error === 'Invalid administrator details' &&
      !conflict.body.includes(legacy.email) && !conflict.body.includes(setupInput.password),
      'the conflict is generic and excludes account credentials',
    ).toBe(true)
    await expectSetupStatus(true)

    const retry = await createAdmin(await csrf(), { ...setupInput, email: 'available-admin@example.test' })
    expect(retry.statusCode).toBe(201)
    await expectSetupStatus(false)
  })

  it('limits one IP after five setup attempts across fresh CSRF sessions', async () => {
    records.push(existingUser('admin'))
    const remoteAddress = '192.0.2.10'
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await createAdmin(await csrf(), setupInput, { remoteAddress })
      expect(response.statusCode).toBe(409)
    }
    const limited = await createAdmin(await csrf(), setupInput, { remoteAddress })
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['cache-control']).toBe('no-store')
    const rateLimitBody = responseJson(limited)
    expect(
      typeof rateLimitBody.error === 'string' && !rateLimitBody.error.toLowerCase().includes('login'),
      'the setup rate-limit response does not mention login',
    ).toBe(true)

    const otherIp = await createAdmin(await csrf(), setupInput, { remoteAddress: '192.0.2.11' })
    expect(otherIp.statusCode).toBe(409)
  })

  it('returns public administrator fields and establishes an authenticated session', async () => {
    const preAuth = await csrf()
    const response = await createAdmin(preAuth, {
      ...setupInput, email: ' First-Admin@Example.Test ', displayName: ' First Administrator ',
    })
    expect(response.statusCode).toBe(201)
    expect(response.headers['cache-control']).toBe('no-store')
    const user = responseUser(response)
    expect(typeof user.id === 'string' && user.id.length > 0, 'the administrator has an ID').toBe(true)
    expect(user.email === setupInput.email, 'the administrator email is normalized').toBe(true)
    expect(user.displayName === setupInput.displayName, 'the administrator display name is trimmed').toBe(true)
    expect(user.role === 'admin', 'the created account is an administrator').toBe(true)

    const cookie = cookieValue(response)
    expect(cookie !== preAuth.cookie, 'the authenticated session uses a new cookie').toBe(true)
    const current = await app.inject({ url: '/api/auth/me', headers: { cookie } })
    expect(current.statusCode).toBe(200)
    const currentUser = responseUser(current)
    expect(publicUserFields.every((field) => currentUser[field] === user[field]), 'the session resolves as the created administrator').toBe(true)
    await expectSetupStatus(false)
  })

  it('publishes the setup request and response schemas in OpenAPI', async () => {
    const response = await app.inject('/api/openapi.json')
    expect(response.statusCode).toBe(200)
    const paths = response.json().paths
    const stringProperty = { type: 'string' }
    expect(paths['/api/setup/status']?.get).toMatchObject({
      responses: { 200: jsonContent({ type: 'object', properties: { required: { type: 'boolean' } } }) },
    })
    expect(paths['/api/setup/admin']?.post).toMatchObject({
      requestBody: jsonContent({
        type: 'object', properties: { email: stringProperty, displayName: stringProperty, password: stringProperty },
      }),
      responses: {
        201: jsonContent({
          type: 'object',
          properties: {
            user: {
              properties: { id: stringProperty, email: stringProperty, displayName: stringProperty, role: stringProperty },
            },
          },
        }),
        409: jsonContent({ type: 'object', properties: { error: stringProperty } }),
      },
    })
  })
})
