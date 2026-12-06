import { randomBytes, randomUUID } from 'node:crypto'
import type { OutgoingHttpHeaders } from 'node:http'
import argon2 from 'argon2'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.ts'
import { encodeCrmCursor } from '../src/companies/pagination.ts'
import { IdempotencyKeyConflictError } from '../src/companies/repository.ts'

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
  idempotencyKey: string
}
type Contact = {
  id: string
  companyId: string
  createdByUserId: string
  name: string
  email: string | null
  createdAt: Date
  updatedAt: Date
  idempotencyKey: string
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

function paginate<T extends { id: string; name: string }>(
  records: T[],
  kind: 'companies' | 'contacts',
  limit: number,
  cursor: { id: string } | null,
  sessionSecret: string,
) {
  const ordered = [...records].sort((left, right) =>
    left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
  )
  const start = cursor ? Math.max(0, ordered.findIndex(({ id }) => id === cursor.id) + 1) : 0
  const selected = ordered.slice(start, start + limit + 1)
  const hasNext = selected.length > limit
  const items = hasNext ? selected.slice(0, limit) : selected
  const last = items.at(-1)
  const nextCursor = hasNext && last
    ? encodeCrmCursor(kind, last, sessionSecret)
    : null
  return { items, nextCursor }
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
  constructor(private readonly sessionSecret: string) {}

  readonly companies = new Map<string, Company>()
  readonly contacts = new Map<string, Contact>()

  async listOwned(ownerUserId: string, page: { limit: number; cursor: { id: string } | null }) {
    const all = [...this.companies.values()]
      .filter((company) => company.ownerUserId === ownerUserId)
      .map((company) => ({
        id: company.id,
        name: company.name,
        contactCount: [...this.contacts.values()].filter((contact) => contact.companyId === company.id).length,
        createdAt: company.createdAt,
        updatedAt: company.updatedAt,
      }))
    const paged = paginate(all, 'companies', page.limit, page.cursor, this.sessionSecret)
    return { items: paged.items, nextCursor: paged.nextCursor }
  }

  async createCompany(input: { name: string; ownerUserId: string; createdByUserId: string; idempotencyKey: string }) {
    const existing = [...this.companies.values()].find((company) =>
      company.ownerUserId === input.ownerUserId && company.idempotencyKey === input.idempotencyKey,
    )
    if (existing) {
      if (existing.name !== input.name) {
        throw new IdempotencyKeyConflictError()
      }
      return { id: existing.id, name: existing.name, createdAt: existing.createdAt, updatedAt: existing.updatedAt }
    }
    const now = new Date()
    const company = { ...input, id: randomUUID(), createdAt: now, updatedAt: now }
    this.companies.set(company.id, company)
    return { id: company.id, name: company.name, createdAt: company.createdAt, updatedAt: company.updatedAt }
  }

  async findOwnedWithContacts(companyId: string, ownerUserId: string, page: { limit: number; cursor: { id: string } | null }) {
    const company = this.companies.get(companyId)
    if (!company || company.ownerUserId !== ownerUserId) return null
    const paged = paginate(
      [...this.contacts.values()].filter((contact) => contact.companyId === company.id),
      'contacts',
      page.limit,
      page.cursor,
      this.sessionSecret,
    )
    return {
      company: { id: company.id, name: company.name, createdAt: company.createdAt, updatedAt: company.updatedAt },
      contacts: paged.items.map(({ id, name, email, createdAt, updatedAt }) => ({ id, name, email, createdAt, updatedAt })),
      nextCursor: paged.nextCursor,
    }
  }

  async createContact(input: {
    companyId: string
    ownerUserId: string
    createdByUserId: string
    idempotencyKey: string
    name: string
    email: string | null
  }) {
    const company = this.companies.get(input.companyId)
    if (!company || company.ownerUserId !== input.ownerUserId) return null
    const existing = [...this.contacts.values()].find((contact) =>
      contact.createdByUserId === input.createdByUserId && contact.idempotencyKey === input.idempotencyKey,
    )
    if (existing) {
      if (existing.companyId !== input.companyId || existing.name !== input.name || existing.email !== input.email) {
        throw new IdempotencyKeyConflictError()
      }
      return {
        id: existing.id,
        companyId: existing.companyId,
        name: existing.name,
        email: existing.email,
        createdAt: existing.createdAt,
        updatedAt: existing.updatedAt,
      }
    }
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
    const sessionSecret = randomBytes(32).toString('base64')
    companyStore = new CompanyStore(sessionSecret)
    const userStore = {
      async findByEmail(email: string) { return users.find((user) => user.email === email) ?? null },
      async findById(id: string) { return users.find((user) => user.id === id) ?? null },
    }
    app = buildApp({
      hasHealthMarker: async () => true,
      auth: {
        sessionSecret,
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

  async function post(
    cookie: string,
    url: string,
    payload: Record<string, unknown>,
    includeCsrf = true,
    idempotencyKey: string | null = randomUUID(),
  ) {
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
        ...(idempotencyKey && { 'idempotency-key': idempotencyKey }),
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

  it('replays the original company and contact when a create is retried with the same key', async () => {
    const cookie = await signIn(0)
    const companyKey = randomUUID()
    const companyBody = { name: 'Northstar Fieldworks' }
    const firstCompany = await post(cookie, '/api/companies', companyBody, true, companyKey)
    const retriedCompany = await post(cookie, '/api/companies', companyBody, true, companyKey)

    expect(firstCompany.statusCode).toBe(201)
    expect(retriedCompany.statusCode).toBe(201)
    expect(retriedCompany.json().company.id).toBe(firstCompany.json().company.id)
    expect(companyStore.companies.size).toBe(1)

    const companyId = firstCompany.json().company.id as string
    const contactKey = randomUUID()
    const contactBody = { name: 'Ari Rowan', email: 'ari.rowan@example.test' }
    const firstContact = await post(cookie, `/api/companies/${companyId}/contacts`, contactBody, true, contactKey)
    const retriedContact = await post(cookie, `/api/companies/${companyId}/contacts`, contactBody, true, contactKey)

    expect(firstContact.statusCode).toBe(201)
    expect(retriedContact.statusCode).toBe(201)
    expect(retriedContact.json().contact.id).toBe(firstContact.json().contact.id)
    expect(companyStore.contacts.size).toBe(1)

    const companyKeyConflict = await post(cookie, '/api/companies', { name: 'Changed Name' }, true, companyKey)
    expect(companyKeyConflict.statusCode).toBe(409)
    const contactKeyConflict = await post(
      cookie,
      `/api/companies/${companyId}/contacts`,
      { name: 'Different Contact' },
      true,
      contactKey,
    )
    expect(contactKeyConflict.statusCode).toBe(409)

    const intentionalDuplicate = await post(cookie, '/api/companies', companyBody, true, randomUUID())
    expect(intentionalDuplicate.statusCode).toBe(201)
    expect(intentionalDuplicate.json().company.id).not.toBe(firstCompany.json().company.id)
  })

  it('paginates companies and contacts with opaque cursors', async () => {
    const cookie = await signIn(0)
    const alpha = await post(cookie, '/api/companies', { name: 'Alpha Company' })
    const duplicateAlpha = await post(cookie, '/api/companies', { name: 'Alpha Company' })
    const beta = await post(cookie, '/api/companies', { name: 'Beta Company' })
    const companyId = alpha.json().company.id as string

    const firstCompanyPage = await app!.inject({ url: '/api/companies?limit=1', headers: { cookie } })
    expect(firstCompanyPage.statusCode).toBe(200)
    expect(firstCompanyPage.json().companies).toHaveLength(1)
    expect(firstCompanyPage.json().companies[0].name).toBe('Alpha Company')
    const companyCursor = firstCompanyPage.json().nextCursor as string
    expect(companyCursor).toBeTruthy()

    const secondCompanyPage = await app!.inject({
      url: `/api/companies?limit=1&cursor=${encodeURIComponent(companyCursor)}`,
      headers: { cookie },
    })
    expect(secondCompanyPage.json().companies).toHaveLength(1)
    const secondCompanyCursor = secondCompanyPage.json().nextCursor as string
    const thirdCompanyPage = await app!.inject({
      url: `/api/companies?limit=1&cursor=${encodeURIComponent(secondCompanyCursor)}`,
      headers: { cookie },
    })
    expect([firstCompanyPage.json().companies[0].id, secondCompanyPage.json().companies[0].id, thirdCompanyPage.json().companies[0].id])
      .toEqual(expect.arrayContaining([
        alpha.json().company.id,
        duplicateAlpha.json().company.id,
        beta.json().company.id,
      ]))
    expect(thirdCompanyPage.json().nextCursor).toBeNull()

    const firstAri = await post(cookie, `/api/companies/${companyId}/contacts`, { name: 'Ari Rowan' })
    const secondAri = await post(cookie, `/api/companies/${companyId}/contacts`, { name: 'Ari Rowan' })
    const zoe = await post(cookie, `/api/companies/${companyId}/contacts`, { name: 'Zoe Park' })
    for (const response of [firstAri, secondAri, zoe]) {
      expect(response.statusCode).toBe(201)
    }
    const firstContactPage = await app!.inject({ url: `/api/companies/${companyId}?limit=1`, headers: { cookie } })
    expect(firstContactPage.statusCode).toBe(200)
    expect(firstContactPage.json().contacts).toHaveLength(1)
    const contactCursor = firstContactPage.json().nextCursor as string

    const secondContactPage = await app!.inject({
      url: `/api/companies/${companyId}?limit=1&cursor=${encodeURIComponent(contactCursor)}`,
      headers: { cookie },
    })
    const secondContactCursor = secondContactPage.json().nextCursor as string
    const thirdContactPage = await app!.inject({
      url: `/api/companies/${companyId}?limit=1&cursor=${encodeURIComponent(secondContactCursor)}`,
      headers: { cookie },
    })
    const contactIds = [
      firstContactPage.json().contacts[0].id,
      secondContactPage.json().contacts[0].id,
      thirdContactPage.json().contacts[0].id,
    ]
    expect(contactIds).toEqual(expect.arrayContaining([
      firstAri.json().contact.id,
      secondAri.json().contact.id,
      zoe.json().contact.id,
    ]))
    expect(thirdContactPage.json().nextCursor).toBeNull()
  })

  it('rejects malformed pagination cursors', async () => {
    const cookie = await signIn(0)
    expect((await app!.inject({ url: '/api/companies?cursor=invalid', headers: { cookie } })).statusCode).toBe(400)
  })

  it('accepts cursors generated from the longest valid multibyte names', async () => {
    const cookie = await signIn(0)
    const name = '界'.repeat(200)
    await post(cookie, '/api/companies', { name })
    await post(cookie, '/api/companies', { name })

    const firstPage = await app!.inject({ url: '/api/companies?limit=1', headers: { cookie } })
    expect(firstPage.statusCode).toBe(200)
    const cursor = firstPage.json().nextCursor as string
    expect(cursor.length).toBeGreaterThan(512)

    const secondPage = await app!.inject({
      url: `/api/companies?limit=1&cursor=${encodeURIComponent(cursor)}`,
      headers: { cookie },
    })
    expect(secondPage.statusCode).toBe(200)
    expect(secondPage.json().companies).toHaveLength(1)
    expect(secondPage.json().nextCursor).toBeNull()
  })

  it('requires authentication, CSRF, and valid client-owned fields', async () => {
    expect((await app!.inject('/api/companies')).statusCode).toBe(401)

    const cookie = await signIn(0)
    const blankName = await post(cookie, '/api/companies', { name: '   ' })
    expect(blankName.statusCode).toBe(400)

    const missingIdempotencyKey = await post(cookie, '/api/companies', { name: 'Missing Key' }, true, null)
    expect(missingIdempotencyKey.statusCode).toBe(400)
    const invalidIdempotencyKey = await post(cookie, '/api/companies', { name: 'Invalid Key' }, true, 'not-a-uuid')
    expect(invalidIdempotencyKey.statusCode).toBe(400)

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
    expect((paths['/api/companies'].post as { parameters: Array<Record<string, unknown>> }).parameters)
      .toContainEqual(expect.objectContaining({ name: 'idempotency-key', in: 'header', required: true }))
    const companyList = paths['/api/companies'].get as { parameters: Array<Record<string, unknown>> }
    expect(companyList.parameters)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'cursor', in: 'query', description: expect.stringContaining('authenticated encryption') }),
        expect.objectContaining({ name: 'limit', in: 'query' }),
      ]))
    expect(JSON.stringify(response.json())).toContain('An opaque cursor protected with authenticated encryption using a server-held key.')
    expect(paths['/api/companies/{companyId}']).toHaveProperty('get')
    expect((paths['/api/companies/{companyId}'].get as { parameters: Array<Record<string, unknown>> }).parameters)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'cursor', in: 'query' }),
        expect.objectContaining({ name: 'limit', in: 'query' }),
      ]))
    expect(paths['/api/companies/{companyId}/contacts']).toHaveProperty('post')
  })
})
