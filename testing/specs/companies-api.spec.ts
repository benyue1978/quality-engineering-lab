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

async function postWithCsrf(request: APIRequestContext, path: string, data: unknown) {
  return requestWithSafeErrors(request, path, {
    method: 'POST',
    headers: { 'X-CSRF-Token': await getCsrfToken(request) },
    data,
  })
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

    const createdCompany = await postWithCsrf(ownerContext, '/api/companies', { name: companyName })
    expect(createdCompany.status()).toBe(201)
    expect(createdCompany.headers()['cache-control']).toBe('no-store')
    const companyBody = await readJson(createdCompany)
    const company = companyBody.company as Record<string, unknown>
    expect(company).toMatchObject({ name: companyName })
    expect(company.ownerUserId).toBeUndefined()
    expect(company.createdByUserId).toBeUndefined()
    expect(typeof company.id).toBe('string')

    const forgedCompany = await postWithCsrf(ownerContext, '/api/companies', {
      name: `Rejected Field ${suffix}`,
      ownerUserId: other.id,
      createdByUserId: other.id,
    })
    expect(forgedCompany.status()).toBe(400)

    const createdContact = await postWithCsrf(
      ownerContext,
      `/api/companies/${company.id}/contacts`,
      { name: contactName, email: contactEmail },
    )
    expect(createdContact.status()).toBe(201)
    const contactBody = await readJson(createdContact)
    expect(contactBody.contact).toMatchObject({ name: contactName, email: contactEmail })
    expect(contactBody.contact.createdByUserId).toBeUndefined()

    const ownerList = await requestWithSafeErrors(ownerContext, '/api/companies')
    expect(ownerList.status()).toBe(200)
    expect(ownerList.headers()['cache-control']).toBe('no-store')
    const ownerListBody = await readJson(ownerList)
    const listedCompany = (ownerListBody.companies as Array<Record<string, unknown>>)
      .find((item) => item.id === company.id)
    expect(listedCompany).toMatchObject({ name: companyName, contactCount: 1 })

    const ownerDetail = await requestWithSafeErrors(ownerContext, `/api/companies/${company.id}`)
    expect(ownerDetail.status()).toBe(200)
    expect(ownerDetail.headers()['cache-control']).toBe('no-store')
    expect((await readJson(ownerDetail)).contacts).toEqual([
      expect.objectContaining({ name: contactName, email: contactEmail }),
    ])

    const restoredOwnerContext = await playwright.request.newContext({
      baseURL,
      storageState: await ownerContext.storageState(),
    })
    try {
      const restoredList = await requestWithSafeErrors(restoredOwnerContext, '/api/companies')
      const restoredBody = await readJson(restoredList)
      expect((restoredBody.companies as Array<Record<string, unknown>>)
        .some((item) => item.id === company.id)).toBe(true)
    } finally {
      await restoredOwnerContext.dispose()
    }

    const otherList = await requestWithSafeErrors(otherContext, '/api/companies')
    expect(otherList.status()).toBe(200)
    const otherListBody = await readJson(otherList)
    expect((otherListBody.companies as Array<Record<string, unknown>>)
      .some((item) => item.id === company.id)).toBe(false)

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
