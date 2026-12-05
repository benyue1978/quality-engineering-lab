import { randomUUID } from 'node:crypto'

import { expect, test as base, type APIRequestContext, type APIResponse, type Page } from '@playwright/test'

interface Credentials {
  email: string
  password: string
}

export function requiredCredential(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required for authentication system tests.`)
  return value
}

export function firstAdminCredentials(): Credentials {
  return {
    email: requiredCredential('FIRST_ADMIN_EMAIL'),
    password: requiredCredential('FIRST_ADMIN_PASSWORD'),
  }
}

export async function requestWithSafeErrors(
  request: APIRequestContext,
  path: string,
  options?: Parameters<APIRequestContext['fetch']>[1],
): Promise<APIResponse> {
  return request.fetch(path, options).catch(() => {
    throw new Error(`Authentication test request failed (${options?.method ?? 'GET'}).`)
  })
}

export async function readJson(response: APIResponse) {
  return response.json().catch(() => {
    throw new Error(`Authentication test received invalid JSON (HTTP ${response.status()}).`)
  })
}

export async function getCsrfToken(request: APIRequestContext): Promise<string> {
  const response = await requestWithSafeErrors(request, '/api/auth/csrf')
  if (response.status() !== 200 || response.headers()['cache-control'] !== 'no-store') {
    throw new Error(`Could not initialize CSRF protection (HTTP ${response.status()}).`)
  }
  const body = await readJson(response)
  if (typeof body?.token !== 'string' || body.token.length === 0) {
    throw new Error('The CSRF response did not contain a token.')
  }
  return body.token
}

export async function signInWithCredentials(request: APIRequestContext, credentials: Credentials) {
  const response = await requestWithSafeErrors(request, '/api/auth/login', {
    method: 'POST',
    headers: { 'X-CSRF-Token': await getCsrfToken(request) },
    data: credentials,
  })
  if (response.status() !== 200) throw new Error(`Test account sign-in failed (HTTP ${response.status()}).`)
  return (await readJson(response)).user as { id: string; email: string; displayName: string; role: string }
}

export async function createRegularUser(adminRequest: APIRequestContext): Promise<Credentials> {
  const credentials = {
    email: `test-user-${randomUUID()}@example.test`,
    password: randomUUID() + randomUUID(),
  }
  const response = await requestWithSafeErrors(adminRequest, '/api/admin/users', {
    method: 'POST',
    headers: { 'X-CSRF-Token': await getCsrfToken(adminRequest) },
    data: { ...credentials, displayName: 'Test User', role: 'user' },
  })
  if (response.status() !== 201) throw new Error(`Test account creation failed (HTTP ${response.status()}).`)
  return credentials
}

export async function browserAction(action: () => Promise<unknown>, description: string) {
  await action().catch(() => { throw new Error(description) })
}

export async function expectBrowserCondition(condition: () => boolean | Promise<boolean>, description: string) {
  // Poll a boolean because locator and URL matchers attach DOM snapshots on failure.
  await expect.poll(async () => {
    try { return await condition() } catch { return false }
  }, description).toBe(true)
}

export async function expectPath(page: Page, pathname: string) {
  await expectBrowserCondition(() => {
    const url = new URL(page.url())
    return url.pathname === pathname && url.search === '' && url.hash === ''
  }, `The browser navigates to ${pathname}.`)
}

export async function enterFieldValue(page: Page, label: string, value: string) {
  // Avoid including credentials in Playwright's fill call labels.
  await browserAction(() => page.getByLabel(label, { exact: true }).evaluate((element, nextValue) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    if (!setter) throw new Error('Could not enter the authentication form value.')
    setter.call(input, nextValue)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value), `Could not enter the ${label} field.`)
}

export const test = base.extend<{ regularCredentials: Credentials }, { suppressPageSnapshots: void }>({
  suppressPageSnapshots: [async ({}, use) => {
    const previous = process.env.PLAYWRIGHT_NO_COPY_PROMPT
    process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1'
    try {
      await use()
    } finally {
      if (previous === undefined) delete process.env.PLAYWRIGHT_NO_COPY_PROMPT
      else process.env.PLAYWRIGHT_NO_COPY_PROMPT = previous
    }
  }, { scope: 'worker', auto: true }],
  regularCredentials: async ({ baseURL, playwright }, use) => {
    if (!baseURL) throw new Error('A base URL is required for authenticated test fixtures.')
    const adminRequest = await playwright.request.newContext({ baseURL })
    let credentials: Credentials
    try {
      await signInWithCredentials(adminRequest, firstAdminCredentials())
      credentials = await createRegularUser(adminRequest)
    } finally {
      await adminRequest.dispose()
    }
    await use(credentials)
  },
})
