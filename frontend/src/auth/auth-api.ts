export interface AuthUser {
  id: string
  email: string
  displayName: string
  role: 'user' | 'admin'
}

export class AuthApiError extends Error {
  constructor(readonly kind: 'credentials' | 'unavailable') {
    super(kind === 'credentials' ? 'Invalid credentials' : 'Authentication request failed')
    this.name = 'AuthApiError'
  }
}

function isAuthUser(value: unknown): value is AuthUser {
  return typeof value === 'object'
    && value !== null
    && 'id' in value
    && typeof value.id === 'string'
    && 'email' in value
    && typeof value.email === 'string'
    && 'displayName' in value
    && typeof value.displayName === 'string'
    && 'role' in value
    && (value.role === 'user' || value.role === 'admin')
}

function isUserResponse(value: unknown): value is { user: AuthUser } {
  return typeof value === 'object'
    && value !== null
    && 'user' in value
    && isAuthUser(value.user)
}

async function readUser(response: Response): Promise<AuthUser> {
  const body: unknown = await response.json().catch(() => null)
  if (!isUserResponse(body)) throw new AuthApiError('unavailable')
  return body.user
}

export async function fetchCurrentUser(signal?: AbortSignal): Promise<AuthUser | null> {
  const response = await fetch('/api/auth/me', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  })

  if (response.status === 401) return null
  if (!response.ok) throw new AuthApiError('unavailable')
  return readUser(response)
}

async function fetchCsrfToken(): Promise<string> {
  const response = await fetch('/api/auth/csrf', {
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw new AuthApiError('unavailable')

  const body: unknown = await response.json().catch(() => null)
  if (typeof body !== 'object' || body === null || !('token' in body) || typeof body.token !== 'string') {
    throw new AuthApiError('unavailable')
  }
  return body.token
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  const csrfToken = await fetchCsrfToken()
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ email, password }),
  })

  if (response.status === 401) throw new AuthApiError('credentials')
  if (!response.ok) throw new AuthApiError('unavailable')
  return readUser(response)
}

export async function signOut(): Promise<void> {
  const csrfToken = await fetchCsrfToken()
  const response = await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'X-CSRF-Token': csrfToken },
  })
  if (!response.ok) throw new AuthApiError('unavailable')
}
