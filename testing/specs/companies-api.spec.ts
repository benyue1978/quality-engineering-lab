import { randomUUID } from 'node:crypto'

import { expect, type APIRequestContext } from '@playwright/test'

import {
  firstAdminCredentials,
  getCsrfToken,
  readJson,
  requestWithSafeErrors,
  signInWithCredentials,
  test,
} from '../fixtures/auth.js'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

async function postWithCsrf(
  request: APIRequestContext,
  path: string,
  data: unknown,
  idempotencyKey = randomUUID(),
) {
  return requestWithSafeErrors(request, path, {
    method: 'POST',
    headers: {
      'X-CSRF-Token': await getCsrfToken(request),
      'Idempotency-Key': idempotencyKey,
    },
    data,
  })
}

async function readAllPages(
  request: APIRequestContext,
  path: string,
  collection: 'companies' | 'contacts',
) {
  const items: Array<Record<string, unknown>> = []
  const seenCursors = new Set<string>()
  let cursor: string | null = null
  do {
    const query = new URLSearchParams({ limit: '1' })
    if (cursor) query.set('cursor', cursor)
    const response = await requestWithSafeErrors(request, `${path}?${query}`)
    expect(response.status()).toBe(200)
    const body = await readJson(response)
    const page = body[collection] as Array<Record<string, unknown>>
    expect(Array.isArray(page)).toBe(true)
    expect(page.length).toBeLessThanOrEqual(1)
    items.push(...page)
    const nextCursor = body.nextCursor
    expect(nextCursor === null || typeof nextCursor === 'string').toBe(true)
    cursor = nextCursor as string | null
    if (cursor) {
      expect(seenCursors.has(cursor)).toBe(false)
      seenCursors.add(cursor)
      expect(seenCursors.size).toBeLessThan(500)
    }
  } while (cursor)
  return items
}

test('creates, reads, and isolates companies and contacts through the public API', {
  tag: ['@credential-sensitive', '@crm-stateful'],
}, async ({ playwright, baseURL, regularCredentials }) => {
  if (!baseURL) throw new Error('A base URL is required for CRM API system tests')

  const ownerContext = await playwright.request.newContext({ baseURL })
  const otherContext = await playwright.request.newContext({ baseURL })
  try {
    await signInWithCredentials(ownerContext, firstAdminCredentials())
    const other = await signInWithCredentials(otherContext, regularCredentials)
    const suffix = randomUUID().slice(0, 8)
    const companyName = `Northstar Fieldworks ${suffix}`
    const contactName = 'Ari Rowan'
    const contactEmail = `ari-rowan-${suffix}@example.test`

    const companyKey = randomUUID()
    const createdCompany = await postWithCsrf(ownerContext, '/api/companies', { name: companyName }, companyKey)
    expect(createdCompany.status()).toBe(201)
    expect(createdCompany.headers()['cache-control']).toBe('no-store')
    const companyBody = await readJson(createdCompany)
    const company = companyBody.company as Record<string, unknown>
    expect(company).toMatchObject({ name: companyName })
    expect(company.ownerUserId).toBeUndefined()
    expect(company.createdByUserId).toBeUndefined()
    expect(typeof company.id).toBe('string')

    const retriedCompany = await postWithCsrf(ownerContext, '/api/companies', { name: companyName }, companyKey)
    expect(retriedCompany.status()).toBe(201)
    expect((await readJson(retriedCompany)).company).toMatchObject({ id: company.id, name: companyName })
    expect((await postWithCsrf(ownerContext, '/api/companies', { name: `Changed ${companyName}` }, companyKey)).status()).toBe(409)

    const secondCompanyName = `${companyName} Secondary`
    const secondCompanyResponse = await postWithCsrf(ownerContext, '/api/companies', { name: secondCompanyName })
    expect(secondCompanyResponse.status()).toBe(201)
    const secondCompany = (await readJson(secondCompanyResponse)).company as Record<string, unknown>
    const duplicateCompanyResponse = await postWithCsrf(ownerContext, '/api/companies', { name: companyName })
    expect(duplicateCompanyResponse.status()).toBe(201)
    const duplicateCompany = (await readJson(duplicateCompanyResponse)).company as Record<string, unknown>
    expect(duplicateCompany.id).not.toBe(company.id)

    const forgedCompany = await postWithCsrf(ownerContext, '/api/companies', {
      name: `Rejected Field ${suffix}`,
      ownerUserId: other.id,
      createdByUserId: other.id,
    })
    expect(forgedCompany.status()).toBe(400)

    const contactKey = randomUUID()
    const createdContact = await postWithCsrf(
      ownerContext,
      `/api/companies/${company.id}/contacts`,
      { name: contactName, email: contactEmail },
      contactKey,
    )
    expect(createdContact.status()).toBe(201)
    const contactBody = await readJson(createdContact)
    expect(contactBody.contact).toMatchObject({ name: contactName, email: contactEmail })
    expect(contactBody.contact.createdByUserId).toBeUndefined()

    const retriedContact = await postWithCsrf(
      ownerContext,
      `/api/companies/${company.id}/contacts`,
      { name: contactName, email: contactEmail },
      contactKey,
    )
    expect(retriedContact.status()).toBe(201)
    expect((await readJson(retriedContact)).contact.id).toBe(contactBody.contact.id)

    const secondContactResponse = await postWithCsrf(ownerContext, `/api/companies/${company.id}/contacts`, {
      name: 'Zoe Park',
    })
    expect(secondContactResponse.status()).toBe(201)
    const secondContact = (await readJson(secondContactResponse)).contact as Record<string, unknown>
    const duplicateContactResponse = await postWithCsrf(ownerContext, `/api/companies/${company.id}/contacts`, {
      name: contactName,
    })
    expect(duplicateContactResponse.status()).toBe(201)
    const duplicateContact = (await readJson(duplicateContactResponse)).contact as Record<string, unknown>

    const ownerList = await requestWithSafeErrors(ownerContext, '/api/companies?limit=1')
    expect(ownerList.status()).toBe(200)
    expect(ownerList.headers()['cache-control']).toBe('no-store')
    const ownerListBody = await readJson(ownerList)
    expect((ownerListBody.companies as Array<Record<string, unknown>>).length).toBeLessThanOrEqual(1)
    expect(typeof ownerListBody.nextCursor).toBe('string')
    const allOwnerCompanies = await readAllPages(ownerContext, '/api/companies', 'companies')
    const listedCompany = allOwnerCompanies
      .find((item) => item.id === company.id)
    expect(listedCompany).toMatchObject({ name: companyName, contactCount: 3 })
    expect(allOwnerCompanies.some((item) => item.id === secondCompany.id)).toBe(true)
    expect(allOwnerCompanies.some((item) => item.id === duplicateCompany.id)).toBe(true)

    const ownerDetail = await requestWithSafeErrors(ownerContext, `/api/companies/${company.id}?limit=1`)
    expect(ownerDetail.status()).toBe(200)
    expect(ownerDetail.headers()['cache-control']).toBe('no-store')
    const firstContactPage = await readJson(ownerDetail)
    expect((firstContactPage.contacts as Array<Record<string, unknown>>).length).toBe(1)
    expect(typeof firstContactPage.nextCursor).toBe('string')
    const allCompanyContacts = await readAllPages(ownerContext, `/api/companies/${company.id}`, 'contacts')
    expect(allCompanyContacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: contactBody.contact.id, name: contactName, email: contactEmail }),
      expect.objectContaining({ id: secondContact.id, name: 'Zoe Park' }),
      expect.objectContaining({ id: duplicateContact.id, name: contactName }),
    ]))

    const restoredOwnerContext = await playwright.request.newContext({
      baseURL,
      storageState: await ownerContext.storageState(),
    })
    try {
      const restoredCompanies = await readAllPages(restoredOwnerContext, '/api/companies', 'companies')
      expect(restoredCompanies.some((item) => item.id === company.id)).toBe(true)
    } finally {
      await restoredOwnerContext.dispose()
    }

    const otherList = await requestWithSafeErrors(otherContext, '/api/companies')
    expect(otherList.status()).toBe(200)
    const otherCompanies = await readAllPages(otherContext, '/api/companies', 'companies')
    expect(otherCompanies.some((item) => item.id === company.id)).toBe(false)

    const otherDetail = await requestWithSafeErrors(otherContext, `/api/companies/${company.id}`)
    expect(otherDetail.status()).toBe(404)
    const otherContact = await postWithCsrf(otherContext, `/api/companies/${company.id}/contacts`, {
      name: 'Unauthorised Contact',
    })
    expect(otherContact.status()).toBe(404)
  } finally {
    await ownerContext.dispose()
    await otherContext.dispose()
  }
})
