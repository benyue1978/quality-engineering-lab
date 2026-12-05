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
}

export class CompaniesApiError extends Error {
  constructor() {
    super('Company request failed')
    this.name = 'CompaniesApiError'
  }
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw new CompaniesApiError()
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

async function mutate<T>(url: string, body: unknown) {
  const token = await csrfToken()
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': token,
    },
    body: JSON.stringify(body),
  })
  return readJson<T>(response)
}

export async function listCompanies() {
  const response = await fetch('/api/companies', { credentials: 'same-origin', cache: 'no-store' })
  const body = await readJson<{ companies?: unknown }>(response)
  if (!Array.isArray(body.companies)) throw new CompaniesApiError()
  return body.companies as CompanySummary[]
}

export async function createCompany(name: string) {
  const body = await mutate<{ company?: unknown }>('/api/companies', { name })
  if (!body.company || typeof body.company !== 'object') throw new CompaniesApiError()
  return body.company as Company
}

export async function getCompany(companyId: string) {
  const response = await fetch(`/api/companies/${encodeURIComponent(companyId)}`, {
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const body = await readJson<{ company?: unknown; contacts?: unknown }>(response)
  if (!body.company || typeof body.company !== 'object' || !Array.isArray(body.contacts)) {
    throw new CompaniesApiError()
  }
  return body as CompanyDetail
}

export async function createContact(companyId: string, input: { name: string; email?: string }) {
  const body = await mutate<{ contact?: unknown }>(
    `/api/companies/${encodeURIComponent(companyId)}/contacts`,
    input,
  )
  if (!body.contact || typeof body.contact !== 'object') throw new CompaniesApiError()
  return body.contact as Contact
}
