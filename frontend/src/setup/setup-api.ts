import type { AuthUser } from '../auth/auth-api'

export class SetupApiError extends Error {
  constructor(readonly kind: 'conflict' | 'unavailable') {
    super(kind === 'conflict' ? 'Administrator setup conflict' : 'Administrator setup request failed')
    this.name = 'SetupApiError'
  }
}

export interface FirstAdministratorInput {
  email: string
  displayName: string
  password: string
}

function isAdministratorResponse(value: unknown): value is { user: AuthUser } {
  if (typeof value !== 'object' || value === null || !('user' in value)) return false
  const user = value.user
  return typeof user === 'object'
    && user !== null
    && 'id' in user && typeof user.id === 'string'
    && 'email' in user && typeof user.email === 'string'
    && 'displayName' in user && typeof user.displayName === 'string'
    && 'role' in user && user.role === 'admin'
}

export async function fetchSetupRequired(signal?: AbortSignal): Promise<boolean> {
  let response: Response
  try {
    response = await fetch('/api/setup/status', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    })
  } catch {
    throw new SetupApiError('unavailable')
  }

  if (!response.ok) throw new SetupApiError('unavailable')
  const body: unknown = await response.json().catch(() => null)
  if (typeof body !== 'object' || body === null || !('required' in body) || typeof body.required !== 'boolean') {
    throw new SetupApiError('unavailable')
  }
  return body.required
}

async function csrfToken(): Promise<string> {
  let response: Response
  try {
    response = await fetch('/api/auth/csrf', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
  } catch {
    throw new SetupApiError('unavailable')
  }

  if (!response.ok) throw new SetupApiError('unavailable')
  const body: unknown = await response.json().catch(() => null)
  if (typeof body !== 'object' || body === null || !('token' in body) || typeof body.token !== 'string') {
    throw new SetupApiError('unavailable')
  }
  return body.token
}

export async function createFirstAdministrator(input: FirstAdministratorInput): Promise<AuthUser> {
  const token = await csrfToken()
  let response: Response
  try {
    response = await fetch('/api/setup/admin', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': token,
      },
      body: JSON.stringify(input),
    })
  } catch {
    throw new SetupApiError('unavailable')
  }

  if (response.status === 409) throw new SetupApiError('conflict')
  if (!response.ok) throw new SetupApiError('unavailable')
  const body: unknown = await response.json().catch(() => null)
  if (!isAdministratorResponse(body)) throw new SetupApiError('unavailable')
  return body.user
}
