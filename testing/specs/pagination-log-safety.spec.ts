import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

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

async function createRecord(request: APIRequestContext, path: string, body: Record<string, string>) {
  return requestWithSafeErrors(request, path, {
    method: 'POST',
    headers: {
      'X-CSRF-Token': await getCsrfToken(request),
      'Idempotency-Key': randomUUID(),
    },
    data: body,
  })
}

test('keeps cursor data private through normal, unmatched, and internally redirected requests', {
  tag: ['@credential-sensitive', '@crm-stateful'],
}, async ({ playwright, baseURL }) => {
  if (!baseURL) throw new Error('A base URL is required for pagination log checks')
  const fixturePath = process.env.PAGINATION_LOG_FIXTURE

  const request = await playwright.request.newContext({ baseURL })
  try {
    await signInWithCredentials(request, firstAdminCredentials())
    const suffix = randomUUID().slice(0, 8)
    const companyAName = `Log Probe ${suffix} Company A`
    const companyBName = `Log Probe ${suffix} Company B`
    const firstCompanyResponse = await createRecord(request, '/api/companies', { name: companyAName })
    const secondCompanyResponse = await createRecord(request, '/api/companies', { name: companyBName })
    expect(firstCompanyResponse.status()).toBe(201)
    expect(secondCompanyResponse.status()).toBe(201)
    const companyA = (await readJson(firstCompanyResponse)).company as { id: string; name: string }

    const firstContactName = `Log Probe ${suffix} Contact A`
    const secondContactName = `Log Probe ${suffix} Contact B`
    const firstContactResponse = await createRecord(
      request,
      `/api/companies/${companyA.id}/contacts`,
      { name: firstContactName },
    )
    const secondContactResponse = await createRecord(
      request,
      `/api/companies/${companyA.id}/contacts`,
      { name: secondContactName },
    )
    expect(firstContactResponse.status()).toBe(201)
    expect(secondContactResponse.status()).toBe(201)

    const companyFirstPage = await requestWithSafeErrors(request, '/api/companies?limit=1')
    expect(companyFirstPage.status()).toBe(200)
    const companyFirstPageBody = await readJson(companyFirstPage) as {
      companies: Array<{ id: string; name: string }>
      nextCursor: string | null
    }
    const companyBoundary = companyFirstPageBody.companies[0]
    expect(companyBoundary).toBeDefined()
    const companyCursor = companyFirstPageBody.nextCursor
    expect(typeof companyCursor).toBe('string')
    const companySecondPage = await requestWithSafeErrors(
      request,
      `/api/companies?limit=1&cursor=${encodeURIComponent(companyCursor as string)}`,
    )
    expect(companySecondPage.status()).toBe(200)
    expect((await readJson(companySecondPage)).companies).toHaveLength(1)

    const contactsFirstPage = await requestWithSafeErrors(request, `/api/companies/${companyA.id}?limit=1`)
    expect(contactsFirstPage.status()).toBe(200)
    const contactsFirstPageBody = await readJson(contactsFirstPage) as {
      contacts: Array<{ id: string; name: string }>
      nextCursor: string | null
    }
    const contactBoundary = contactsFirstPageBody.contacts[0]
    expect(contactBoundary).toBeDefined()
    const contactCursor = contactsFirstPageBody.nextCursor
    expect(typeof contactCursor).toBe('string')
    const contactsSecondPage = await requestWithSafeErrors(
      request,
      `/api/companies/${companyA.id}?limit=1&cursor=${encodeURIComponent(contactCursor as string)}`,
    )
    expect(contactsSecondPage.status()).toBe(200)
    expect((await readJson(contactsSecondPage)).contacts).toHaveLength(1)

    const unmatched = await requestWithSafeErrors(
      request,
      `/api/pagination-log-unmatched-${suffix}?cursor=${encodeURIComponent(companyCursor as string)}`,
    )
    expect(unmatched.status()).toBe(404)
    expect(await readJson(unmatched)).toEqual({ error: 'Not Found' })

    const redirectPath = `/pagination-log-redirect-${suffix}`
    const redirected = await requestWithSafeErrors(
      request,
      `${redirectPath}?cursor=${encodeURIComponent(companyCursor as string)}`,
    )
    expect(redirected.status()).toBe(200)
    expect(await redirected.text()).toContain('<html')

    if (fixturePath) {
      await mkdir(dirname(resolve(fixturePath)), { recursive: true })
      // The Compose script reads this bind-mounted fixture on the host; it contains only generated test records.
      await writeFile(resolve(fixturePath), JSON.stringify({
        companyName: companyBoundary.name,
        companyId: companyBoundary.id,
        companyCursor,
        legacyCompanyCursor: Buffer.from(JSON.stringify({
          kind: 'companies',
          id: companyBoundary.id,
          name: companyBoundary.name,
        })).toString('base64url'),
        contactName: contactBoundary.name,
        contactId: contactBoundary.id,
        contactCursor,
        legacyContactCursor: Buffer.from(JSON.stringify({
          kind: 'contacts',
          id: contactBoundary.id,
          name: contactBoundary.name,
        })).toString('base64url'),
        redirectPath,
        unmatchedPath: `/api/pagination-log-unmatched-${suffix}`,
      }), { mode: 0o644 })
    }
  } finally {
    await request.dispose()
  }
})
