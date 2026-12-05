import { randomBytes, randomUUID } from 'node:crypto'
import type { OutgoingHttpHeaders } from 'node:http'
import argon2 from 'argon2'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.ts'
import { UserConflictError } from '../src/users/repository.ts'

type SessionValue = Record<string, unknown>
type Callback = (error?: Error) => void
type GetCallback = (error: Error | null, session?: SessionValue | null) => void
type User = {
  id: string
  email: string
  displayName: string
  role: 'user' | 'admin'
  status: 'active' | 'deactivated'
  passwordHash: string
  createdAt: Date
  updatedAt: Date
  deactivatedAt: Date | null
  authVersion: number
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function cookieValue(response: { headers: OutgoingHttpHeaders }) {
  const header = response.headers['set-cookie']
  const first = Array.isArray(header) ? header[0] : header
  expect(first).toBeTruthy()
  return first!.split(';', 1)[0]
}

class TestSessionStore {
  readonly values = new Map<string, SessionValue>()

  set(id: string, value: SessionValue, callback: Callback) {
    this.values.set(id, clone(value))
    callback()
  }

  get(id: string, callback: GetCallback) {
    const value = this.values.get(id)
    callback(null, value ? clone(value) : null)
  }

  compareAndSet(id: string, _generation: string, value: SessionValue, callback: Callback) {
    if (!this.values.has(id)) {
      callback(Object.assign(new Error('Session missing or changed'), { code: 'ENOENT' }))
      return
    }
    this.values.set(id, clone(value))
    callback()
  }

  destroy(id: string, callback: Callback) {
    this.values.delete(id)
    callback()
  }
}

class UserStore {
  readonly records = new Map<string, User>()

  async findByEmail(email: string) {
    return [...this.records.values()].find((user) => user.email === email && !user.deactivatedAt) ?? null
  }

  async findById(id: string) {
    const user = this.records.get(id)
    return user && !user.deactivatedAt ? user : null
  }

  async list() {
    return [...this.records.values()].sort((left, right) => left.email.localeCompare(right.email))
  }

  async create(input: { email: string; displayName: string; passwordHash: string; role: User['role'] }) {
    if ([...this.records.values()].some((user) => user.email === input.email)) throw new UserConflictError()
    const now = new Date()
    const user = { ...input, id: randomUUID(), status: 'active' as const, createdAt: now, updatedAt: now, deactivatedAt: null, authVersion: 0 }
    this.records.set(user.id, user)
    return user
  }

  async update(id: string, input: Partial<Pick<User, 'email' | 'displayName' | 'role'>>) {
    const user = this.records.get(id)
    if (!user) return null
    if (input.email && [...this.records.values()].some((record) => record.id !== id && record.email === input.email)) {
      throw new UserConflictError()
    }
    if (input.role === 'user' && user.role === 'admin' && !user.deactivatedAt && this.activeAdmins() === 1) throw new UserConflictError()
    Object.assign(user, input, { updatedAt: new Date() })
    return user
  }

  async deactivate(id: string) {
    const user = this.records.get(id)
    if (!user) return null
    if (user.role === 'admin' && !user.deactivatedAt && this.activeAdmins() === 1) throw new UserConflictError()
    user.deactivatedAt = new Date()
    user.status = 'deactivated'
    user.authVersion += 1
    user.updatedAt = new Date()
    return user
  }

  async reactivate(id: string) {
    const user = this.records.get(id)
    if (!user) return null
    user.deactivatedAt = null
    user.status = 'active'
    user.updatedAt = new Date()
    return user
  }

  private activeAdmins() {
    return [...this.records.values()].filter((user) => user.role === 'admin' && !user.deactivatedAt).length
  }
}

describe('administrative user routes', () => {
  let app: FastifyInstance | undefined
  let sessionStore: TestSessionStore
  let users: UserStore
  let admin: User
  let regular: User
  let adminPassword: string
  let regularPassword: string

  beforeEach(async () => {
    users = new UserStore()
    sessionStore = new TestSessionStore()
    adminPassword = randomBytes(24).toString('base64url')
    regularPassword = randomBytes(24).toString('base64url')
    const now = new Date()
    admin = {
      id: randomUUID(), email: 'admin@example.test', displayName: 'Administrator', role: 'admin',
      status: 'active',
      passwordHash: await argon2.hash(adminPassword, { type: argon2.argon2id }),
      createdAt: now, updatedAt: now, deactivatedAt: null, authVersion: 0,
    }
    regular = {
      id: randomUUID(), email: 'regular@example.test', displayName: 'Regular User', role: 'user',
      status: 'active',
      passwordHash: await argon2.hash(regularPassword, { type: argon2.argon2id }),
      createdAt: now, updatedAt: now, deactivatedAt: null, authVersion: 0,
    }
    users.records.set(admin.id, admin)
    users.records.set(regular.id, regular)
    app = buildApp({
      hasHealthMarker: async () => true,
      auth: {
        sessionSecret: randomBytes(32).toString('base64'),
        sessionStore,
        users,
        userManagement: users,
      },
    } as unknown as Parameters<typeof buildApp>[0])
    await app.ready()
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  async function signIn(email: string, password: string) {
    const csrf = await app!.inject('/api/auth/csrf')
    const response = await app!.inject({
      method: 'POST', url: '/api/auth/login',
      headers: { cookie: cookieValue(csrf), 'x-csrf-token': csrf.json().token, 'sec-fetch-site': 'same-origin' },
      payload: { email, password },
    })
    expect(response.statusCode).toBe(200)
    return cookieValue(response)
  }

  async function csrf(cookie: string) {
    const response = await app!.inject({ url: '/api/auth/csrf', headers: { cookie } })
    expect(response.statusCode).toBe(200)
    return { cookie: cookieValue(response), token: response.json().token as string }
  }

  async function mutate(cookie: string, method: 'POST' | 'PATCH', url: string, body?: Record<string, unknown>, token?: string) {
    const fresh = token ? { cookie, token } : await csrf(cookie)
    return await app!.inject({
      method, url,
      headers: { cookie: fresh.cookie, 'x-csrf-token': fresh.token, 'sec-fetch-site': 'same-origin' },
      ...(body === undefined ? {} : { payload: body }),
    })
  }

  it('requires authentication, administrator role, and CSRF for management changes', async () => {
    expect((await app!.inject('/api/admin/users')).statusCode).toBe(401)

    const regularCookie = await signIn(regular.email, regularPassword)
    expect((await app!.inject({ url: '/api/admin/users', headers: { cookie: regularCookie } })).statusCode).toBe(403)
    expect((await mutate(regularCookie, 'POST', '/api/admin/users', {
      email: 'forbidden@example.test', displayName: 'Forbidden', password: 'long-enough-password',
    })).statusCode).toBe(403)

    const adminCookie = await signIn(admin.email, adminPassword)
    const noCsrf = await app!.inject({
      method: 'POST', url: '/api/admin/users',
      headers: { cookie: adminCookie, 'sec-fetch-site': 'same-origin' },
      payload: { email: 'no-csrf@example.test', displayName: 'No CSRF', password: 'long-enough-password' },
    })
    expect(noCsrf.statusCode).toBe(403)
  })

  it('limits repeated administrator user-list reads by client IP', async () => {
    const cookie = await signIn(admin.email, adminPassword)
    const remoteAddress = '192.0.2.30'
    for (let request = 0; request < 60; request += 1) {
      const response = await app!.inject({ url: '/api/admin/users', headers: { cookie }, remoteAddress })
      expect(response.statusCode).toBe(200)
    }

    const limited = await app!.inject({ url: '/api/admin/users', headers: { cookie }, remoteAddress })
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['cache-control']).toBe('no-store')
    expect(limited.json().error).toBe('Too many user-management requests. Try again later.')

    const otherIp = await app!.inject({
      url: '/api/admin/users', headers: { cookie }, remoteAddress: '192.0.2.31',
    })
    expect(otherIp.statusCode).toBe(200)
  })

  it('lists, creates, reads, and updates users without exposing credentials or changing IDs', async () => {
    const cookie = await signIn(admin.email, adminPassword)
    const list = await app!.inject({ url: '/api/admin/users', headers: { cookie } })
    expect(list.statusCode).toBe(200)
    expect(list.json().users).toHaveLength(2)
    expect(list.json().users[0]).toMatchObject({ createdAt: expect.any(String), updatedAt: expect.any(String) })
    expect(JSON.stringify(list.json())).not.toMatch(/passwordHash|password_hash/iu)

    const initialPassword = randomBytes(24).toString('base64url')
    const create = await mutate(cookie, 'POST', '/api/admin/users', {
      email: ' Managed@Example.Test ', displayName: ' Managed Account ', password: initialPassword,
    })
    expect(create.statusCode).toBe(201)
    const created = create.json().user
    expect(created).toMatchObject({
      email: 'managed@example.test', displayName: 'Managed Account', role: 'user', status: 'active',
      createdAt: expect.any(String), updatedAt: expect.any(String), deactivatedAt: null,
    })
    expect(JSON.stringify(created)).not.toContain(initialPassword)
    expect(JSON.stringify(created)).not.toMatch(/passwordHash|password_hash/iu)

    const duplicate = await mutate(cookie, 'POST', '/api/admin/users', {
      email: 'MANAGED@example.test', displayName: 'Duplicate', password: initialPassword,
    })
    expect(duplicate.statusCode).toBe(409)

    const id = created.id as string
    const detail = await app!.inject({ url: `/api/admin/users/${id}`, headers: { cookie } })
    expect(detail.statusCode).toBe(200)
    const updated = await mutate(cookie, 'PATCH', `/api/admin/users/${id}`, {
      email: 'renamed@example.test', displayName: 'Updated Account', role: 'admin',
    })
    expect(updated.statusCode).toBe(200)
    expect(updated.json().user).toMatchObject({
      id, email: 'renamed@example.test', displayName: 'Updated Account', role: 'admin', status: 'active',
    })
    expect(Date.parse(updated.json().user.updatedAt)).toBeGreaterThanOrEqual(Date.parse(created.updatedAt))
  })

  it('keeps the final administrator active and preserves user IDs through deactivation', async () => {
    const cookie = await signIn(admin.email, adminPassword)
    const regularCookie = await signIn(regular.email, regularPassword)
    expect((await mutate(cookie, 'PATCH', `/api/admin/users/${admin.id}`, { role: 'user' })).statusCode).toBe(409)
    expect((await mutate(cookie, 'POST', `/api/admin/users/${admin.id}/deactivate`)).statusCode).toBe(409)

    const deactivate = await mutate(cookie, 'POST', `/api/admin/users/${regular.id}/deactivate`)
    expect(deactivate.statusCode).toBe(200)
    expect(deactivate.json().user).toMatchObject({
      id: regular.id, status: 'deactivated', deactivatedAt: expect.any(String),
    })
    expect((await app!.inject({ url: '/api/auth/me', headers: { cookie: regularCookie } })).statusCode).toBe(401)

    const reactivate = await mutate(cookie, 'POST', `/api/admin/users/${regular.id}/reactivate`)
    expect(reactivate.statusCode).toBe(200)
    expect(reactivate.json().user).toMatchObject({ id: regular.id, status: 'active', deactivatedAt: null })
  })

  it('rejects an administrator session issued before deactivation after reactivation', async () => {
    const adminCookie = await signIn(admin.email, adminPassword)
    const promoted = await mutate(adminCookie, 'PATCH', `/api/admin/users/${regular.id}`, { role: 'admin' })
    expect(promoted.statusCode).toBe(200)
    const staleCookie = await signIn(regular.email, regularPassword)

    expect((await mutate(adminCookie, 'POST', `/api/admin/users/${regular.id}/deactivate`)).statusCode).toBe(200)
    expect((await mutate(adminCookie, 'POST', `/api/admin/users/${regular.id}/reactivate`)).statusCode).toBe(200)

    const staleAdminRequest = await app!.inject({ url: '/api/admin/users', headers: { cookie: staleCookie } })
    expect(staleAdminRequest.statusCode).toBe(401)
  })

  it('publishes all management routes and schemas in OpenAPI', async () => {
    const response = await app!.inject('/api/openapi.json')
    expect(response.statusCode).toBe(200)
    expect(response.json().paths).toMatchObject({
      '/api/admin/users': { get: expect.any(Object), post: expect.any(Object) },
      '/api/admin/users/{id}': { get: expect.any(Object), patch: expect.any(Object) },
      '/api/admin/users/{id}/deactivate': { post: expect.any(Object) },
      '/api/admin/users/{id}/reactivate': { post: expect.any(Object) },
    })
  })
})
