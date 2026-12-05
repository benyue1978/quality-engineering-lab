import { randomBytes, randomUUID } from 'node:crypto'
import type { OutgoingHttpHeaders } from 'node:http'
import argon2 from 'argon2'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.ts'

type User = {
  id: string
  email: string
  displayName: string
  role: 'user' | 'admin'
  passwordHash: string
  deactivatedAt: Date | null
  authVersion: number
}
type SessionValue = Record<string, unknown>
type StoreCallback = (error?: Error) => void
type GetCallback = (error: Error | null, session?: SessionValue | null) => void

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function missingSessionError() {
  return Object.assign(new Error('Session missing or changed'), { code: 'ENOENT' })
}

class TestSessionStore {
  readonly values = new Map<string, SessionValue>()
  readonly destroyed: string[] = []
  failGet = false

  set(sessionStoreId: string, session: SessionValue, callback: StoreCallback) {
    this.values.set(sessionStoreId, clone(session))
    callback()
  }

  get(sessionStoreId: string, callback: GetCallback) {
    if (this.failGet) {
      callback(new Error('test store unavailable'))
      return
    }
    const session = this.values.get(sessionStoreId)
    callback(null, session ? clone(session) : null)
  }

  compareAndSet(sessionStoreId: string, expectedGeneration: string, session: SessionValue, callback: StoreCallback) {
    const current = this.values.get(sessionStoreId)
    const metadata = current?.__fastifySessionMetadata as { generation?: string } | undefined
    if (!current || (metadata?.generation ?? sessionStoreId) !== expectedGeneration) {
      callback(missingSessionError())
      return
    }
    this.values.set(sessionStoreId, clone(session))
    callback()
  }

  destroy(sessionStoreId: string, callback: StoreCallback) {
    this.destroyed.push(sessionStoreId)
    this.values.delete(sessionStoreId)
    callback()
  }
}

function cookieValue(response: { headers: OutgoingHttpHeaders }) {
  const header = response.headers['set-cookie']
  const first = Array.isArray(header) ? header[0] : header
  expect(first).toBeTruthy()
  return first!.split(';', 1)[0]
}

describe('authentication routes', () => {
  let app: FastifyInstance | undefined
  let sessionStore: TestSessionStore
  let user: User
  let password: string

  beforeEach(async () => {
    password = randomBytes(24).toString('base64url')
    user = {
      id: randomUUID(),
      email: 'crm-user@example.test',
      displayName: 'CRM User',
      role: 'user',
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
      deactivatedAt: null,
      authVersion: 0,
    }
    sessionStore = new TestSessionStore()
    const users = {
      async findByEmail(email: string) { return email === user.email && !user.deactivatedAt ? user : null },
      async findById(id: string) { return id === user.id && !user.deactivatedAt ? user : null },
    }
    app = buildApp({
      hasHealthMarker: async () => true,
      trustProxy: true,
      auth: {
        sessionSecret: randomBytes(32).toString('base64'),
        sessionStore,
        users,
      },
    } as unknown as Parameters<typeof buildApp>[0])
    await app.ready()
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  async function csrf() {
    const response = await app!.inject('/api/auth/csrf')
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    return { cookie: cookieValue(response), token: response.json().token as string }
  }

  async function login(cookie: string, token: string, email = user.email, pass = password, extraHeaders = {}) {
    return app!.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie, 'x-csrf-token': token, 'sec-fetch-site': 'same-origin', ...extraHeaders },
      payload: { email, password: pass },
    })
  }

  it('rotates the session and CSRF secret, restores the user, and destroys the session on logout', async () => {
    const beforeLogin = await csrf()
    const response = await login(beforeLogin.cookie, beforeLogin.token)

    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    const authenticatedCookie = cookieValue(response)
    expect(authenticatedCookie).not.toBe(beforeLogin.cookie)
    const body = response.json()
    expect(body).toEqual({ user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role } })

    const current = await app!.inject({ url: '/api/auth/me', headers: { cookie: authenticatedCookie } })
    expect(current.statusCode).toBe(200)
    expect(current.headers['cache-control']).toBe('no-store')
    expect(current.json()).toEqual(body)

    const afterLogin = await app!.inject({ url: '/api/auth/csrf', headers: { cookie: authenticatedCookie } })
    expect(afterLogin.statusCode).toBe(200)
    const postLoginCookie = cookieValue(afterLogin)
    const postLoginToken = afterLogin.json().token as string
    expect(postLoginToken).not.toBe(beforeLogin.token)

    const oldToken = await app!.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: postLoginCookie, 'x-csrf-token': beforeLogin.token, 'sec-fetch-site': 'same-origin' },
    })
    expect(oldToken.statusCode).toBe(403)

    const crossSite = await app!.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: postLoginCookie, 'x-csrf-token': postLoginToken, 'sec-fetch-site': 'cross-site' },
    })
    expect(crossSite.statusCode).toBe(403)

    const logout = await app!.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: postLoginCookie, 'x-csrf-token': postLoginToken, 'sec-fetch-site': 'same-origin' },
    })
    expect(logout.statusCode).toBe(204)
    expect(logout.headers['cache-control']).toBe('no-store')

    const anonymous = await app!.inject({ url: '/api/auth/me', headers: { cookie: postLoginCookie } })
    expect(anonymous.statusCode).toBe(401)
  })

  it('returns the same generic response for unknown emails and incorrect passwords', async () => {
    const preAuth = await csrf()
    const unknown = await login(preAuth.cookie, preAuth.token, 'missing@example.test', password)
    const wrongPassword = await login(preAuth.cookie, preAuth.token, user.email, `${password}-wrong`)

    expect(unknown.statusCode).toBe(401)
    expect(wrongPassword.statusCode).toBe(401)
    expect(unknown.json()).toEqual(wrongPassword.json())
    expect(unknown.headers['cache-control']).toBe('no-store')
  })

  it('rejects missing CSRF tokens and cross-site login requests', async () => {
    const preAuth = await csrf()
    const missingToken = await app!.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie: preAuth.cookie, 'sec-fetch-site': 'same-origin' },
      payload: { email: user.email, password },
    })
    expect(missingToken.statusCode).toBe(403)

    const crossSite = await login(preAuth.cookie, preAuth.token, user.email, password, { 'sec-fetch-site': 'cross-site' })
    expect(crossSite.statusCode).toBe(403)
  })

  it('sets an HttpOnly SameSite cookie and enables Secure for trusted HTTPS', async () => {
    const http = await app!.inject('/api/auth/csrf')
    const httpCookie = String(http.headers['set-cookie'])
    expect(httpCookie).toContain('HttpOnly')
    expect(httpCookie).toContain('SameSite=Lax')
    expect(httpCookie).toContain('Path=/')
    const expires = httpCookie.match(/Expires=([^;]+)/)
    expect(expires).not.toBeNull()
    const remainingTtl = Date.parse(expires![1]) - Date.now()
    expect(remainingTtl).toBeGreaterThan(11.5 * 60 * 60 * 1000)
    expect(remainingTtl).toBeLessThan(12.1 * 60 * 60 * 1000)
    expect(httpCookie).not.toMatch(/(?:^|;\s*)Secure(?:;|$)/i)

    const https = await app!.inject({ url: '/api/auth/csrf', headers: { 'x-forwarded-proto': 'https' } })
    expect(String(https.headers['set-cookie'])).toMatch(/(?:^|;\s*)Secure(?:;|$)/i)
  })

  it('limits login attempts from one client address', async () => {
    const preAuth = await csrf()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await login(preAuth.cookie, preAuth.token, user.email, `${password}-wrong`)
      expect(response.statusCode).toBe(401)
    }
    const limited = await login(preAuth.cookie, preAuth.token, user.email, `${password}-wrong`)
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['cache-control']).toBe('no-store')

    const logout = await app!.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: preAuth.cookie, 'x-csrf-token': preAuth.token, 'sec-fetch-site': 'same-origin' },
    })
    expect(logout.statusCode).toBe(204)
  })

  it('limits CSRF token issuance from one client address', async () => {
    const remoteAddress = '192.0.2.30'
    for (let request = 0; request < 60; request += 1) {
      const response = await app!.inject({ url: '/api/auth/csrf', remoteAddress })
      expect(response.statusCode).toBe(200)
    }

    const limited = await app!.inject({ url: '/api/auth/csrf', remoteAddress })
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['cache-control']).toBe('no-store')
    expect(limited.json()).toEqual({ error: 'Too many authentication requests. Try again later.' })

    const otherIp = await app!.inject({ url: '/api/auth/csrf', remoteAddress: '192.0.2.31' })
    expect(otherIp.statusCode).toBe(200)
  })

  it('fails closed when PostgreSQL session reads fail and leaves health public', async () => {
    const preAuth = await csrf()
    const loginResponse = await login(preAuth.cookie, preAuth.token)
    expect(loginResponse.statusCode).toBe(200)
    sessionStore.failGet = true

    const protectedResponse = await app!.inject({
      url: '/api/auth/me',
      headers: { cookie: cookieValue(loginResponse) },
    })
    expect(protectedResponse.statusCode).toBe(500)
    expect(JSON.stringify(protectedResponse.json())).not.toContain('test store unavailable')

    const health = await app!.inject('/api/health')
    expect(health.statusCode).toBe(200)
    expect(health.json()).toEqual({ status: 'healthy' })
  })

  it('rejects deactivated users at login and destroys their existing session', async () => {
    const preAuth = await csrf()
    const loginResponse = await login(preAuth.cookie, preAuth.token)
    expect(loginResponse.statusCode).toBe(200)
    const cookie = cookieValue(loginResponse)
    const destructionCount = sessionStore.destroyed.length

    user.deactivatedAt = new Date()
    const rejectedLoginCsrf = await csrf()
    expect((await login(rejectedLoginCsrf.cookie, rejectedLoginCsrf.token)).statusCode).toBe(401)

    const current = await app!.inject({ url: '/api/auth/me', headers: { cookie } })
    expect(current.statusCode).toBe(401)
    expect(sessionStore.destroyed).toHaveLength(destructionCount + 1)
  })

  it('rejects a session issued before deactivation even after the account is reactivated', async () => {
    const preAuth = await csrf()
    const loginResponse = await login(preAuth.cookie, preAuth.token)
    expect(loginResponse.statusCode).toBe(200)
    const cookie = cookieValue(loginResponse)

    user.deactivatedAt = new Date()
    user.authVersion += 1
    user.deactivatedAt = null

    const current = await app!.inject({ url: '/api/auth/me', headers: { cookie } })
    expect(current.statusCode).toBe(401)
    expect(sessionStore.destroyed.length).toBeGreaterThan(0)
  })

  it('publishes the authentication routes in OpenAPI', async () => {
    const response = await app!.inject('/api/openapi.json')
    expect(response.statusCode).toBe(200)
    expect(response.json().paths).toMatchObject({
      '/api/auth/csrf': { get: expect.any(Object) },
      '/api/auth/login': { post: expect.any(Object) },
      '/api/auth/logout': { post: expect.any(Object) },
      '/api/auth/me': { get: expect.any(Object) },
    })
  })
})
