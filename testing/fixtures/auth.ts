import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test as base, type APIRequestContext } from '@playwright/test'

export interface AuthStorageStates {
  userOne: string
  userTwo: string
}

function requiredCredential(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required for authenticated test fixtures`)
  return value
}

async function createUserState(
  baseURL: string,
  emailVariable: string,
  passwordVariable: string,
  filePath: string,
  requestFactory: { newContext(options: { baseURL: string }): Promise<APIRequestContext> },
) {
  const requestContext = await requestFactory.newContext({ baseURL })
  try {
    const csrfResponse = await requestContext.get('/api/auth/csrf')
    if (!csrfResponse.ok()) throw new Error('Could not initialize the isolated authentication storage state.')
    const csrfBody: unknown = await csrfResponse.json().catch(() => null)
    if (typeof csrfBody !== 'object' || csrfBody === null || !('token' in csrfBody) || typeof csrfBody.token !== 'string') {
      throw new Error('Could not initialize the isolated authentication storage state.')
    }

    const loginResponse = await requestContext.post('/api/auth/login', {
      headers: { 'X-CSRF-Token': csrfBody.token },
      data: {
        email: requiredCredential(emailVariable),
        password: requiredCredential(passwordVariable),
      },
    })
    if (!loginResponse.ok()) throw new Error('Could not initialize the isolated authentication storage state.')

    await requestContext.storageState({ path: filePath })
    await chmod(filePath, 0o600)
  } finally {
    await requestContext.dispose()
  }
}

export const test = base.extend<{ authStorageStates: AuthStorageStates }>({
  authStorageStates: async ({ baseURL, playwright }, use) => {
    if (!baseURL) throw new Error('A base URL is required for authenticated test fixtures.')
    const directory = await mkdtemp(join(tmpdir(), 'quality-engineering-lab-auth-'))
    await chmod(directory, 0o700)

    try {
      const userOne = join(directory, 'user-one.json')
      const userTwo = join(directory, 'user-two.json')
      await createUserState(baseURL, 'DEMO_USER_ONE_EMAIL', 'DEMO_USER_ONE_PASSWORD', userOne, playwright.request)
      await createUserState(baseURL, 'DEMO_USER_TWO_EMAIL', 'DEMO_USER_TWO_PASSWORD', userTwo, playwright.request)
      await use({ userOne, userTwo })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
})
