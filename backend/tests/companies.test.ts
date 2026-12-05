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
  authVersion: number
}
type SessionValue = Record<string, unknown>
type StoreCallback = (error?: Error) => void
type GetCallback = (error: Error | null, session?: SessionValue | null) => void
type Company = {
  id: string
  name: string
  ownerUserId: string
  createdByUserId: string
  createdAt: Date
  updatedAt: Date
}
type Contact = {
  id: string
  companyId: string
  createdByUserId: string
  name: string
  email: string | null
  createdAt: Date
  updatedAt: Date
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

  set(id: string, value: SessionValue, callback: StoreCallback) {
    this.values.set(id, clone(value))
    callback()
  }

  get(id: string, callback: GetCallback) {
    const value = this.values.get(id)
    callback(null, value ? clone(value) : null)
  }

  compareAndSet(id: string, _generation: string, value: SessionValue, callback: StoreCallback) {
    if (!this.values.has(id)) {
      callback(Object.assign(new Error('Session missing or changed'), { code: 'ENOENT' }))
      return
    }
    this.values.set(id, clone(value))
    callback()
  }

  destroy(id: string, callback: StoreCallback) {
    this.values.delete(id)
    callback()
  }
}

class CompanyStore {
  readonly companies = new Map<string, Company>()
  readonly contacts = new Map<string, Contact>()

  async listOwned(ownerUserId: string) {
    return [...this.companies.values()]
      .filter((company) => company.ownerUserId === ownerUserId)
      .map((company) => ({
        id: company.id,
        name: company.name,
        contactCount: [...this.contacts.values()].filter((contact) => contact.companyId === company.id).length,
        createdAt: company.createdAt,
        updatedAt: company.updatedAt,
      }))
  }

  async createCompany(input: { name: string; ownerUserId: string; createdByUserId: string }) {
    const now = new Date()
    const company = { ...input, id: randomUUID(), createdAt: now, updatedAt: now }
    this.companies.set(company.id, company)
    return { id: company.id, name: company.name, createdAt: company.createdAt, updatedAt: company.updatedAt }
  }

  async findOwnedWithContacts(companyId: string, ownerUserId: string) {
    const company = this.companies.get(companyId)
    if (!company || company.ownerUserId !== ownerUserId) return null
    return {
      company: { id: company.id, name: company.name, createdAt: company.createdAt, updatedAt: company.updatedAt },
      contacts: [...this.contacts.values()]
        .filter((contact) => contact.companyId === company.id)
        .map(({ id, name, email, createdAt, updatedAt }) => ({ id, name, email, createdAt, updatedAt })),
    }
  }

  async createContact(input: {
    companyId: string
    ownerUserId: string
    createdByUserId: string
    name: string
    email: string | null
  }) {
    const company = this.companies.get(input.companyId)
    if (!company || company.ownerUserId !== input.ownerUserId) return null
    const now = new Date()
    const contact = { ...input, id: randomUUID(), createdAt: now, updatedAt: now }
    this.contacts.set(contact.id, contact)
    return {
      id: contact.id,
      companyId: contact.companyId,
      name: contact.name,
      email: contact.email,
      createdAt: contact.createdAt,
      updatedAt: contact.updatedAt,
    }
  }
}

describe('company and contact routes', () => {
  let app: FastifyInstance | undefined
  let sessionStore: TestSessionStore
  let companyStore: CompanyStore
  let users: User[]
  let passwords: string[]

  beforeEach(async () => {
    users = [
      { id: randomUUID(), email: 'owner@example.test', displayName: 'Company Owner', role: 'user', passwordHash: '', authVersion: 0 },
      { id: randomUUID(), email: 'other@example.test', displayName: 'Other User', role: 'user', passwordHash: '', authVersion: 0 },
    ]
    passwords = [randomBytes(24).toString('base64url'), randomBytes(24).toString('base64url')]
    for (let index = 0; index < users.length; index += 1) {
      users[index].passwordHash = await argon2.hash(passwords[index], { type: argon2.argon2id })
    }
    sessionStore = new TestSessionStore()
    companyStore = new CompanyStore()
    const userStore = {
      async findByEmail(email: string) { return users.find((user) => user.email === email) ?? null },
      async findById(id: string) { return users.find((user) => user.id === id) ?? null },
    }
    app = buildApp({
      hasHealthMarker: async () => true,
      auth: {
        sessionSecret: randomBytes(32).toString('base64'),
        sessionStore,
        users: userStore,
        companies: companyStore,
      },
    } as unknown as Parameters<typeof buildApp>[0])
    await app.ready()
  })

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  async function signIn(index: number) {
    const csrf = await app!.inject('/api/auth/csrf')
    const response = await app!.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        cookie: cookieValue(csrf),
        'x-csrf-token': csrf.json().token,
        'sec-fetch-site': 'same-origin',
      },
      payload: { email: users[index].email, password: passwords[index] },
    })
    expect(response.statusCode).toBe(200)
    return cookieValue(response)
  }

  async function post(cookie: string, url: string, payload: Record<string, unknown>, includeCsrf = true) {
    const csrf = includeCsrf
      ? await app!.inject({ url: '/api/auth/csrf', headers: { cookie } })
      : undefined
    return app!.inject({
      method: 'POST',
      url,
      headers: {
        cookie,
        'sec-fetch-site': 'same-origin',
        ...(csrf && {
          cookie: cookieValue(csrf),
          'x-csrf-token': csrf.json().token as string,
        }),
      },
      payload,
    })
  }

  it('creates and lists a company with ownership assigned from the signed-in user', async () => {
    const cookie = await signIn(0)
    const created = await post(cookie, '/api/companies', { name: '  Northstar Fieldworks  ' })

    expect(created.statusCode).toBe(201)
    expect(created.headers['cache-control']).toBe('no-store')
    const body = created.json()
    expect(body.company).toMatchObject({ name: 'Northstar Fieldworks' })
    expect(body.company.id).toMatch(/^[0-9a-f-]+$/u)
    expect(body.company.ownerUserId).toBeUndefined()
    expect(companyStore.companies.get(body.company.id)).toMatchObject({
      ownerUserId: users[0].id,
      createdByUserId: users[0].id,
    })

    const list = await app!.inject({ url: '/api/companies', headers: { cookie } })
    expect(list.statusCode).toBe(200)
    expect(list.headers['cache-control']).toBe('no-store')
    expect(list.json().companies).toHaveLength(1)
    expect(list.json().companies[0]).toMatchObject({ name: 'Northstar Fieldworks', contactCount: 0 })
  })

  it('returns a company with contacts only to its owner', async () => {
    const ownerCookie = await signIn(0)
    const created = await post(ownerCookie, '/api/companies', { name: 'Northstar Fieldworks' })
    const companyId = created.json().company.id as string
    const contactResponse = await post(ownerCookie, `/api/companies/${companyId}/contacts`, {
      name: 'Ari Rowan',
      email: 'ari.rowan@example.test',
    })

    expect(contactResponse.statusCode).toBe(201)
    expect(companyStore.contacts.get(contactResponse.json().contact.id)).toMatchObject({
      createdByUserId: users[0].id,
      companyId,
    })
    const detail = await app!.inject({ url: `/api/companies/${companyId}`, headers: { cookie: ownerCookie } })
    expect(detail.statusCode).toBe(200)
    expect(detail.json().contacts).toEqual([expect.objectContaining({ name: 'Ari Rowan', email: 'ari.rowan@example.test' })])

    const otherCookie = await signIn(1)
    expect((await app!.inject({ url: '/api/companies', headers: { cookie: otherCookie } })).json().companies).toEqual([])
    expect((await app!.inject({ url: `/api/companies/${companyId}`, headers: { cookie: otherCookie } })).statusCode).toBe(404)
    expect((await post(otherCookie, `/api/companies/${companyId}/contacts`, { name: 'Unauthorized Contact' })).statusCode).toBe(404)
  })

  it('requires authentication, CSRF, and valid client-owned fields', async () => {
    expect((await app!.inject('/api/companies')).statusCode).toBe(401)

    const cookie = await signIn(0)
    const blankName = await post(cookie, '/api/companies', { name: '   ' })
    expect(blankName.statusCode).toBe(400)

    const suppliedOwner = await post(cookie, '/api/companies', {
      name: 'Northstar Fieldworks',
      ownerUserId: users[1].id,
    })
    expect(suppliedOwner.statusCode).toBe(400)

    const noCsrf = await post(cookie, '/api/companies', { name: 'Northstar Fieldworks' }, false)
    expect(noCsrf.statusCode).toBe(403)

    const suppliedCreator = await post(cookie, '/api/companies', { name: 'Northstar Fieldworks', createdByUserId: users[0].id })
    expect(suppliedCreator.statusCode).toBe(400)
  })

  it('documents the CRM routes in OpenAPI', async () => {
    const response = await app!.inject('/api/openapi.json')
    expect(response.statusCode).toBe(200)
    const paths = response.json().paths as Record<string, Record<string, unknown>>
    expect(paths['/api/companies']).toHaveProperty('get')
    expect(paths['/api/companies']).toHaveProperty('post')
    expect(paths['/api/companies/{companyId}']).toHaveProperty('get')
    expect(paths['/api/companies/{companyId}/contacts']).toHaveProperty('post')
  })
})
