export interface Company {
  id: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface CompanySummary extends Company {
  contactCount: number
}

export interface Contact {
  id: string
  name: string
  email: string | null
  createdAt: string
  updatedAt: string
}

export interface CompanyDetail {
  company: Company
  contacts: Contact[]
  nextCursor: string | null
}

export interface CompanyPage {
  companies: CompanySummary[]
  nextCursor: string | null
}

export class CompaniesApiError extends Error {
  constructor(readonly reason: 'invalid-pagination-cursor' | null = null) {
    super('Company request failed')
    this.name = 'CompaniesApiError'
  }
}

export function isInvalidPaginationCursorError(error: unknown) {
  return error instanceof CompaniesApiError && error.reason === 'invalid-pagination-cursor'
}

export function createIdempotencyKey() {
  const cryptography = globalThis.crypto
  if (typeof cryptography.randomUUID === 'function') return cryptography.randomUUID()

  const bytes = cryptography.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    if (response.status === 400) {
      const body = await response.json().catch(() => null) as { error?: unknown } | null
      if (body?.error === 'Invalid pagination cursor') {
        throw new CompaniesApiError('invalid-pagination-cursor')
      }
    }
    throw new CompaniesApiError()
  }
  try {
    return await response.json() as T
  } catch {
    throw new CompaniesApiError()
  }
}

async function csrfToken() {
  const response = await fetch('/api/auth/csrf', {
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const body = await readJson<{ token?: unknown }>(response)
  if (typeof body.token !== 'string' || body.token.length === 0) throw new CompaniesApiError()
  return body.token
}

async function mutate<T>(url: string, body: unknown, idempotencyKey: string) {
  const token = await csrfToken()
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': token,
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  })
  return readJson<T>(response)
}

function paginationQuery(options?: { cursor?: string; limit?: number }) {
  const query = new URLSearchParams()
  if (options?.cursor) query.set('cursor', options.cursor)
  if (options?.limit !== undefined) query.set('limit', String(options.limit))
  const value = query.toString()
  return value ? `?${value}` : ''
}

function readNextCursor(value: unknown) {
  if (value !== null && typeof value !== 'string') throw new CompaniesApiError()
  return value
}

export async function listCompanies(options?: { cursor?: string; limit?: number }): Promise<CompanyPage> {
  const response = await fetch(`/api/companies${paginationQuery(options)}`, {
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const body = await readJson<{ companies?: unknown; nextCursor?: unknown }>(response)
  if (!Array.isArray(body.companies)) throw new CompaniesApiError()
  return { companies: body.companies as CompanySummary[], nextCursor: readNextCursor(body.nextCursor) }
}

export async function createCompany(name: string, idempotencyKey: string) {
  const body = await mutate<{ company?: unknown }>('/api/companies', { name }, idempotencyKey)
  if (!body.company || typeof body.company !== 'object') throw new CompaniesApiError()
  return body.company as Company
}

export async function getCompany(companyId: string, options?: { cursor?: string; limit?: number; signal?: AbortSignal }) {
  const response = await fetch(`/api/companies/${encodeURIComponent(companyId)}${paginationQuery(options)}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: options?.signal,
  })
  const body = await readJson<{ company?: unknown; contacts?: unknown; nextCursor?: unknown }>(response)
  if (!body.company || typeof body.company !== 'object' || !Array.isArray(body.contacts)) {
    throw new CompaniesApiError()
  }
  return { ...body, nextCursor: readNextCursor(body.nextCursor) } as CompanyDetail
}

export async function createContact(
  companyId: string,
  input: { name: string; email?: string },
  idempotencyKey: string,
) {
  const body = await mutate<{ contact?: unknown }>(
    `/api/companies/${encodeURIComponent(companyId)}/contacts`,
    input,
    idempotencyKey,
  )
  if (!body.contact || typeof body.contact !== 'object') throw new CompaniesApiError()
  return body.contact as Contact
}
