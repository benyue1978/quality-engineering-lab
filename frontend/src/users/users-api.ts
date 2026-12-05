export type UserRole = 'user' | 'admin'
export type UserStatus = 'active' | 'deactivated'

export interface ManagedUser {
  id: string
  email: string
  displayName: string
  role: UserRole
  status: UserStatus
  createdAt: string
  updatedAt: string
  deactivatedAt: string | null
}

export interface NewManagedUser {
  email: string
  displayName: string
  password: string
  role: UserRole
}

export interface ManagedUserUpdate {
  email?: string
  displayName?: string
  role?: UserRole
}

export class UsersApiError extends Error {
  constructor() {
    super('User management request failed')
    this.name = 'UsersApiError'
  }
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw new UsersApiError()
  try {
    return await response.json() as T
  } catch {
    throw new UsersApiError()
  }
}

async function csrfToken() {
  const response = await fetch('/api/auth/csrf', { credentials: 'same-origin', cache: 'no-store' })
  const body = await readJson<{ token?: unknown }>(response)
  if (typeof body.token !== 'string') throw new UsersApiError()
  return body.token
}

async function mutate<T>(url: string, method: 'POST' | 'PATCH', body?: unknown): Promise<T> {
  const token = await csrfToken()
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'X-CSRF-Token': token,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return readJson<T>(response)
}

export async function listManagedUsers() {
  const response = await fetch('/api/admin/users', { credentials: 'same-origin', cache: 'no-store' })
  const body = await readJson<{ users?: unknown }>(response)
  if (!Array.isArray(body.users)) throw new UsersApiError()
  return body.users as ManagedUser[]
}

export async function createManagedUser(input: NewManagedUser) {
  return mutate<{ user: ManagedUser }>('/api/admin/users', 'POST', input)
}

export async function updateManagedUser(id: string, input: ManagedUserUpdate) {
  return mutate<{ user: ManagedUser }>(`/api/admin/users/${encodeURIComponent(id)}`, 'PATCH', input)
}

export async function deactivateManagedUser(id: string) {
  return mutate<{ user: ManagedUser }>(`/api/admin/users/${encodeURIComponent(id)}/deactivate`, 'POST')
}

export async function reactivateManagedUser(id: string) {
  return mutate<{ user: ManagedUser }>(`/api/admin/users/${encodeURIComponent(id)}/reactivate`, 'POST')
}
