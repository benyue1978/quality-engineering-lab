import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

const user = {
  id: '6d535e73-1805-4311-953f-a894c0f4ddf2',
  email: 'first-admin@example.test',
  displayName: 'First Administrator',
  role: 'admin',
}
const companyId = '3b1520c7-30aa-4222-9963-b62c8da65dd6'
const secondCompanyId = '8ea7123b-c763-4c9b-b8a1-bf55ab8b93d4'
const companyTimestamp = '2026-12-05T10:00:00.000Z'
const contact = {
  id: '097e1987-6f67-40f1-8c9e-147f6e7c846b',
  name: 'Ari Rowan',
  email: 'ari.rowan@example.test',
  createdAt: companyTimestamp,
  updatedAt: companyTimestamp,
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.resetModules()
  document.getElementById('root')?.remove()
  window.history.replaceState(null, '', '/')
  vi.doUnmock('react-dom/client')
  vi.unstubAllGlobals()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

async function renderApplication(path: string) {
  let application: ReactNode
  vi.doMock('react-dom/client', () => ({
    createRoot: () => ({ render: (element: ReactNode) => { application = element } }),
  }))
  const root = document.createElement('div')
  root.id = 'root'
  document.body.append(root)
  window.history.replaceState(null, '', path)
  await import('./main')
  return render(application!, { container: root })
}

function mockCrmApi({
  failList = false,
  failCompanyPage = false,
  invalidCompanyCursor = false,
  failCompanyRefresh = false,
  listResponses = [],
  contactPostResponse,
  contactPostResponses = [],
  contactRefreshResponse,
  contactPageResponse,
  includeSecondCompany = false,
  companyPostFailures = 0,
  contactPostFailures = 0,
  companyPageSize = 50,
  contactPageSize = 50,
  failContactPage = false,
  failContactRefresh = false,
  contactNameCompare = (left, right) => left.localeCompare(right),
  authRole = 'admin',
  initialContacts = [],
}: {
  failList?: boolean
  failCompanyPage?: boolean
  invalidCompanyCursor?: boolean
  failCompanyRefresh?: boolean
  listResponses?: Array<Response | Promise<Response>>
  contactPostResponse?: Promise<Response>
  contactPostResponses?: Array<Promise<Response>>
  contactRefreshResponse?: Promise<Response>
  contactPageResponse?: Promise<Response>
  includeSecondCompany?: boolean
  companyPostFailures?: number
  contactPostFailures?: number
  companyPageSize?: number
  contactPageSize?: number
  failContactPage?: boolean
  failContactRefresh?: boolean
  contactNameCompare?: (left: string, right: string) => number
  authRole?: 'user' | 'admin'
  initialContacts?: typeof contact[]
} = {}) {
  const companies = [{
    id: companyId,
    name: 'Northstar Fieldworks',
    contactCount: 0,
    createdAt: companyTimestamp,
    updatedAt: companyTimestamp,
  }]
  if (includeSecondCompany) companies.push({
    id: secondCompanyId,
    name: 'Wayfarer Analytics',
    contactCount: 0,
    createdAt: companyTimestamp,
    updatedAt: companyTimestamp,
  })
  const contacts = [...initialContacts]
  const contactsByCompany = new Map<string, typeof contacts>([[companyId, contacts], [secondCompanyId, []]])
  const calls: Array<{ path: string; init?: RequestInit }> = []
  let listRequestIndex = 0
  let companyPostCount = 0
  let contactPostCount = 0
  let contactPageResponseUsed = false
  let contactRefreshResponseUsed = false

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const requestUrl = new URL(path, 'http://crm.test')
    const routePath = requestUrl.pathname
    calls.push({ path, init })
    if (routePath === '/api/setup/status') return Response.json({ required: false })
    if (routePath === '/api/auth/me') return Response.json({ user: { ...user, role: authRole } })
    if (routePath === '/api/auth/csrf') return Response.json({ token: 'crm-csrf-token' })
    if (routePath === '/api/companies' && init?.method === 'POST') {
      if (companyPostCount < companyPostFailures) {
        companyPostCount += 1
        return Response.json({ error: 'Unavailable' }, { status: 503 })
      }
      companyPostCount += 1
      const body = JSON.parse(String(init.body)) as { name: string }
      const created = { ...companies[0], id: 'f13eb6d6-17b8-4861-93bf-8abfab5022ce', name: body.name }
      companies.push(created)
      return Response.json({ company: created }, { status: 201 })
    }
    if (routePath === '/api/companies') {
      if (failCompanyRefresh && companyPostCount > 0) return Response.json({ error: 'Unavailable' }, { status: 500 })
      if (invalidCompanyCursor && requestUrl.searchParams.has('cursor')) {
        return Response.json({ error: 'Invalid pagination cursor' }, { status: 400 })
      }
      if (failCompanyPage && requestUrl.searchParams.has('cursor')) return Response.json({ error: 'Unavailable' }, { status: 500 })
      const configuredResponse = listResponses[listRequestIndex]
      listRequestIndex += 1
      if (configuredResponse) return await configuredResponse
      if (failList) return Response.json({ error: 'Internal Server Error' }, { status: 500 })
      const orderedCompanies = [...companies].sort((left, right) => left.name.localeCompare(right.name))
      const offset = Number(requestUrl.searchParams.get('cursor') ?? 0)
      return Response.json({
        companies: orderedCompanies.slice(offset, offset + companyPageSize),
        nextCursor: offset + companyPageSize < orderedCompanies.length ? String(offset + companyPageSize) : null,
      })
    }
    const contactCollectionPath = routePath.match(/^\/api\/companies\/([^/]+)\/contacts$/)
    if (contactCollectionPath && init?.method === 'POST') {
      if (contactPostCount < contactPostFailures) {
        contactPostCount += 1
        return Response.json({ error: 'Unavailable' }, { status: 503 })
      }
      const postIndex = contactPostCount
      contactPostCount += 1
      const configuredPostResponse = contactPostResponses[postIndex] ?? contactPostResponse
      if (configuredPostResponse) {
        const response = await configuredPostResponse
        if (response.ok) {
          const result = await response.clone().json() as { contact?: typeof contact }
          const created = result.contact
          const existing = contactsByCompany.get(contactCollectionPath[1])
          if (created && existing && !existing.some(({ id }) => id === created.id)) existing.push(created)
        }
        return response
      }
      const body = JSON.parse(String(init.body)) as { name: string; email?: string }
      const created = {
        ...contact,
        ...body,
        email: body.email ?? '',
        id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0',
      }
      contactsByCompany.get(contactCollectionPath[1])?.push(created)
      return Response.json({ contact: created }, { status: 201 })
    }
    const companyDetailPath = routePath.match(/^\/api\/companies\/([^/]+)$/)
    if (companyDetailPath) {
      if (contactPageResponse && requestUrl.searchParams.has('cursor') && !contactPageResponseUsed) {
        contactPageResponseUsed = true
        return await contactPageResponse
      }
      if (contactRefreshResponse && contactPostCount > 0 && !contactRefreshResponseUsed) {
        contactRefreshResponseUsed = true
        return await contactRefreshResponse
      }
      if (failContactRefresh && contactPostCount > 0) {
        return Response.json({ error: 'Service Unavailable' }, { status: 503 })
      }
      if (failContactPage && requestUrl.searchParams.has('cursor')) {
        return Response.json({ error: 'Internal Server Error' }, { status: 500 })
      }
      const company = companies.find(({ id }) => id === companyDetailPath[1])
      if (!company) return Response.json({ error: 'Not Found' }, { status: 404 })
      const companyContacts = contactsByCompany.get(company.id) ?? []
      const orderedContacts = [...companyContacts].sort((left, right) =>
        contactNameCompare(left.name, right.name) || left.id.localeCompare(right.id))
      const offset = Number(requestUrl.searchParams.get('cursor') ?? 0)
      return Response.json({
        company: { id: company.id, name: company.name, createdAt: companyTimestamp, updatedAt: companyTimestamp },
        contacts: orderedContacts.slice(offset, offset + contactPageSize),
        nextCursor: offset + contactPageSize < orderedContacts.length ? String(offset + contactPageSize) : null,
      })
    }
    if (path.startsWith('/api/companies/')) return Response.json({ error: 'Not Found' }, { status: 404 })
    throw new Error(`Unexpected request: ${path}`)
  }))

  return { calls }
}

test('lists and creates a company through the authenticated UI with a CSRF token', async () => {
  const { calls } = mockCrmApi()
  await renderApplication('/companies')

  expect(await screen.findByRole('heading', { name: 'Companies' })).toBeDefined()
  const main = screen.getByRole('main')
  expect(main.id).toBe('companies-main')
  expect(within(main).queryByRole('navigation')).toBeNull()
  expect(screen.getByRole('link', { name: 'Skip to main content' }).getAttribute('href'))
    .toBe('#companies-main')
  const navigation = screen.getByRole('navigation', { name: 'Workspace navigation' })
  expect(within(navigation).getByRole('link', { name: 'Companies' }).getAttribute('aria-current')).toBe('page')
  expect(within(navigation).getByRole('link', { name: 'Account' })).toBeDefined()
  expect(await screen.findByText('Northstar Fieldworks')).toBeDefined()
  expect(screen.getByText('1 company shown')).toBeDefined()
  expect(screen.queryByText(/companies loaded/iu)).toBeNull()
  const nameField = screen.getByLabelText('Company name') as HTMLInputElement
  expect(nameField.required).toBe(true)
  fireEvent.change(nameField, { target: { value: '  Redwood Research Group  ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))

  expect(await screen.findByText('Redwood Research Group')).toBeDefined()
  await waitFor(() => expect(calls.some(({ path, init }) =>
    path === '/api/companies' && init?.method === 'POST' &&
    new Headers(init.headers).get('X-CSRF-Token') === 'crm-csrf-token' &&
    Boolean(new Headers(init.headers).get('Idempotency-Key')?.match(/^[0-9a-f-]{36}$/iu)) &&
    JSON.parse(String(init.body)).name === 'Redwood Research Group',
  )).toBe(true))
})

test('uses the session status in the administrator page title while authorization is unresolved', async () => {
  const session = deferred<Response>()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/setup/status') return Response.json({ required: false })
    if (input === '/api/auth/me') return session.promise
    throw new Error(`Unexpected request: ${String(input)}`)
  }))

  await renderApplication('/admin/users')
  await waitFor(() => expect(document.title).toBe('Checking your session | Quality Engineering Lab'))

  session.resolve(Response.json({ error: 'Unavailable' }, { status: 503 }))
  await waitFor(() => expect(document.title).toBe('Session unavailable | Quality Engineering Lab'))
  expect((await screen.findByRole('alert')).textContent).toBe('Your session could not be checked.')
})

test('focuses the company name field when its value contains only spaces', async () => {
  mockCrmApi()
  await renderApplication('/companies')

  const field = await screen.findByLabelText('Company name')
  fireEvent.change(field, { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))

  expect((await screen.findByRole('alert')).textContent).toContain('Company name is required.')
  expect(field.getAttribute('aria-invalid')).toBe('true')
  expect(document.activeElement).toBe(field)
})

test('reuses a company create key when retrying the same draft after an error', async () => {
  const { calls } = mockCrmApi({ companyPostFailures: 1 })
  await renderApplication('/companies')

  const field = await screen.findByLabelText('Company name')
  fireEvent.change(field, { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('could not be saved')
  expect(alert.textContent).not.toMatch(/try again|retry/iu)

  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))
  expect(await screen.findByText('Redwood Research Group')).toBeDefined()
  const keys = calls
    .filter(({ path, init }) => path === '/api/companies' && init?.method === 'POST')
    .map(({ init }) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(keys[0]).not.toBeNull()
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/iu)
  expect(keys[1]).toBe(keys[0])
})

test('creates an idempotency UUID when randomUUID is unavailable in the browser context', async () => {
  const { calls } = mockCrmApi()
  vi.stubGlobal('crypto', {
    getRandomValues: (bytes: Uint8Array) => {
      bytes.set(bytes.map((_, index) => index))
      return bytes
    },
  })
  await renderApplication('/companies')

  fireEvent.change(await screen.findByLabelText('Company name'), { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))
  expect(await screen.findByText('Redwood Research Group')).toBeDefined()

  const request = calls.find(({ path, init }) => path === '/api/companies' && init?.method === 'POST')
  expect(new Headers(request?.init?.headers).get('Idempotency-Key'))
    .toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu)
})

test('loads the next company page only after the user asks for it', async () => {
  mockCrmApi({ includeSecondCompany: true, companyPageSize: 1 })
  await renderApplication('/companies')

  expect(await screen.findByText('Northstar Fieldworks')).toBeDefined()
  expect(screen.queryByText('Wayfarer Analytics')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Load more companies' }))

  expect(await screen.findByText('Wayfarer Analytics')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Load more companies' })).toBeNull()
})

test('gives a clear next step when another company page fails to load', async () => {
  mockCrmApi({
    companyPageSize: 1,
    includeSecondCompany: true,
    listResponses: [
      Response.json({ companies: [{
        id: companyId,
        name: 'Northstar Fieldworks',
        contactCount: 0,
        createdAt: companyTimestamp,
        updatedAt: companyTimestamp,
      }], nextCursor: '1' }),
      Response.json({ companies: [{
        id: companyId,
        name: 'Northstar Fieldworks',
        contactCount: 0,
        createdAt: companyTimestamp,
        updatedAt: companyTimestamp,
      }], nextCursor: '1' }),
      Response.json({ error: 'Unavailable' }, { status: 500 }),
    ],
  })
  await renderApplication('/companies')

  fireEvent.click(await screen.findByRole('button', { name: 'Load more companies' }))

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Select Load more companies to continue.')
  expect(alert.textContent).not.toMatch(/try again|retry/iu)
})

test('clears a rejected company cursor and directs the user to refresh the first page', async () => {
  mockCrmApi({
    includeSecondCompany: true,
    companyPageSize: 1,
    invalidCompanyCursor: true,
  })
  await renderApplication('/companies')

  fireEvent.click(await screen.findByRole('button', { name: 'Load more companies' }))

  expect(await screen.findByText(
    'Company pagination is out of date. Refresh the page to restart from the first page.',
  )).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Load more companies' })).toBeNull()
})

test('keeps a newly created company when the initial list response arrives late', async () => {
  const staleList = deferred<Response>()
  const initialSnapshot = Response.json({ companies: [{
    id: companyId,
    name: 'Northstar Fieldworks',
    contactCount: 0,
    createdAt: companyTimestamp,
    updatedAt: companyTimestamp,
  }], nextCursor: null })
  mockCrmApi({ listResponses: [initialSnapshot, staleList.promise] })
  await renderApplication('/companies')

  fireEvent.change(await screen.findByLabelText('Company name'), { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))

  expect(await screen.findByText('Redwood Research Group')).toBeDefined()
  staleList.resolve(Response.json({ companies: [{
    id: companyId,
    name: 'Northstar Fieldworks',
    contactCount: 0,
    createdAt: companyTimestamp,
    updatedAt: companyTimestamp,
  }], nextCursor: null }))
  await waitFor(() => expect(screen.getByText('Redwood Research Group')).toBeDefined())
})

test('shows a failed company list without presenting it as empty', async () => {
  mockCrmApi({ failList: true })
  await renderApplication('/companies')

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Refresh the page')
  expect(alert.textContent).not.toMatch(/try again|retry/iu)
  expect(await screen.findByRole('heading', { name: 'Company list' })).toBeDefined()
  expect(screen.queryByText('Company list unavailable.')).toBeNull()
  expect(screen.queryByText(/No companies yet/)).toBeNull()
  expect(screen.queryByRole('button', { name: /try again|retry/iu })).toBeNull()
})

test('reloads the complete company list after creating when the initial list failed', async () => {
  const unavailable = () => Response.json({ error: 'Unavailable' }, { status: 500 })
  mockCrmApi({ listResponses: [unavailable(), unavailable()] })
  await renderApplication('/companies')
  expect((await screen.findByRole('alert')).textContent).toContain('Refresh the page')

  fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))

  expect(await screen.findByText('Northstar Fieldworks')).toBeDefined()
  expect(await screen.findByText('Redwood Research Group')).toBeDefined()
  expect(screen.queryByText('Company list unavailable.')).toBeNull()
})

test('keeps the company list unavailable if the refresh after create also fails', async () => {
  const unavailable = () => Response.json({ error: 'Unavailable' }, { status: 500 })
  mockCrmApi({ listResponses: [
    unavailable(),
    unavailable(),
    unavailable(),
  ] })
  await renderApplication('/companies')
  expect((await screen.findByRole('alert')).textContent).toContain('Refresh the page')

  fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))

  expect((await screen.findByRole('alert')).textContent).toContain('Company was saved')
  expect(screen.queryByText('No companies yet. Add the first one above.')).toBeNull()
})

test('clears a stale pagination error when a create refresh starts', async () => {
  mockCrmApi({
    failCompanyPage: true,
    failCompanyRefresh: true,
    includeSecondCompany: true,
    companyPageSize: 1,
  })
  await renderApplication('/companies')

  fireEvent.click(await screen.findByRole('button', { name: 'Load more companies' }))
  expect(await screen.findByText('More companies could not be loaded. Select Load more companies to continue.')).toBeDefined()

  fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))

  expect(await screen.findByText('Company was saved, but the company list could not be refreshed. Reload to see the latest records.')).toBeDefined()
  expect(screen.queryByText('More companies could not be loaded. Select Load more companies to continue.')).toBeNull()
})

test('shows company contacts and adds one through the nested detail route', async () => {
  const { calls } = mockCrmApi()
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByRole('heading', { name: 'Northstar Fieldworks' })).toBeDefined()
  expect(screen.getByText('No contacts yet. Add the first contact above.')).toBeDefined()
  const contactName = screen.getByLabelText('Contact name') as HTMLInputElement
  expect(contactName.required).toBe(true)
  fireEvent.change(contactName, { target: { value: 'Ari Rowan' } })
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'ari.rowan@example.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  expect(await screen.findByText('Ari Rowan')).toBeDefined()
  expect(screen.getByText('ari.rowan@example.test')).toBeDefined()
  const createCall = calls.find(({ path, init }) => path.endsWith('/contacts') && init?.method === 'POST')
  expect(new Headers(createCall?.init?.headers).get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/iu)
})

test('shows workspace navigation with Manage users for administrators', async () => {
  mockCrmApi()
  await renderApplication('/companies')

  const navigation = await screen.findByRole('navigation', { name: 'Workspace navigation' })
  expect(document.title).toBe('Companies | Quality Engineering Lab')
  expect(within(navigation).getByRole('link', { name: 'Companies' }).getAttribute('aria-current')).toBe('page')
  expect(within(navigation).getByRole('link', { name: 'Account' })).toBeDefined()
  expect(within(navigation).getByRole('link', { name: 'Manage users' })).toBeDefined()
})

test('does not expose Manage users in workspace navigation to regular users', async () => {
  mockCrmApi({ authRole: 'user' })
  await renderApplication('/companies')

  const navigation = await screen.findByRole('navigation', { name: 'Workspace navigation' })
  expect(within(navigation).queryByRole('link', { name: 'Manage users' })).toBeNull()
  expect(within(navigation).getByRole('link', { name: 'Companies' }).getAttribute('aria-current')).toBe('page')
})

test('shows a skip link and workspace navigation on the company detail route', async () => {
  mockCrmApi()
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByRole('heading', { name: 'Northstar Fieldworks' })).toBeDefined()
  expect(document.title).toBe('Company details | Quality Engineering Lab')
  const main = screen.getByRole('main')
  expect(main.id).toBe('company-detail-main')
  expect(within(main).queryByRole('navigation')).toBeNull()
  expect(screen.getByRole('link', { name: 'Skip to main content' }).getAttribute('href'))
    .toBe('#company-detail-main')
  const navigation = screen.getByRole('navigation', { name: 'Workspace navigation' })
  expect(within(navigation).getByRole('link', { name: 'Companies' }).getAttribute('aria-current'))
    .toBe('location')
  expect(within(navigation).getByRole('link', { name: 'Account' })).toBeDefined()
})

test('shows a recovery link instead of an empty contacts list when company loading fails', async () => {
  mockCrmApi()
  await renderApplication('/companies/unknown')

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe("We couldn't load this company. Refresh the page or return to Companies.")
  expect(screen.getByRole('link', { name: 'Back to companies' })).toBeDefined()
  expect(screen.queryByText('No contacts yet. Add the first contact above.')).toBeNull()
})

test('focuses the contact name field when its value contains only spaces', async () => {
  mockCrmApi()
  await renderApplication(`/companies/${companyId}`)

  const field = await screen.findByLabelText('Contact name')
  fireEvent.change(field, { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  expect((await screen.findByRole('alert')).textContent).toContain('Contact name is required.')
  expect(field.getAttribute('aria-invalid')).toBe('true')
  const descriptionId = field.getAttribute('aria-describedby')
  expect(descriptionId).toBeTruthy()
  expect(document.getElementById(descriptionId!)).not.toBeNull()
  expect(document.activeElement).toBe(field)
})

test('labels email as optional and omits it from a contact without an email address', async () => {
  const { calls } = mockCrmApi()
  await renderApplication(`/companies/${companyId}`)

  const emailField = await screen.findByLabelText('Email (optional)')
  expect(emailField).toBeDefined()
  expect(emailField.getAttribute('spellcheck')).toBe('false')
  fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  expect(await screen.findByText('Ari Rowan')).toBeDefined()
  const createCall = calls.find(({ path, init }) => path.endsWith('/contacts') && init?.method === 'POST')
  const body = JSON.parse(String(createCall?.init?.body)) as Record<string, unknown>
  expect(body).not.toHaveProperty('email')
})

test('loads the next contact page from the nested detail route', async () => {
  const secondContact = { ...contact, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0', name: 'Zoe Park' }
  mockCrmApi({
    initialContacts: [{ ...contact, name: 'Ari Rowan' }, secondContact],
    contactPageSize: 1,
  })
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByText('Ari Rowan')).toBeDefined()
  expect(screen.queryByText('Zoe Park')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))

  expect(await screen.findByText('Zoe Park')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Load more contacts' })).toBeNull()
})

test('keeps contacts in name-and-ID order after adding a contact', async () => {
  const existingMaya = {
    ...contact,
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Maya Chen',
    email: 'existing@example.test',
  }
  const { calls } = mockCrmApi({
    initialContacts: [
      { ...contact, id: '00000000-0000-4000-8000-000000000003', name: 'Zoe Park', email: '' },
      existingMaya,
      { ...contact, id: '00000000-0000-4000-8000-000000000002', name: 'Ari Rowan', email: '' },
    ],
  })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Maya Chen' } })
  fireEvent.change(screen.getByLabelText('Email (optional)'), { target: { value: 'created@example.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect(await screen.findByText('created@example.test')).toBeDefined()

  const rows = within(screen.getByRole('list')).getAllByRole('listitem')
  expect(rows.map((row) => row.textContent)).toEqual([
    'Ari Rowan',
    'Maya Chenexisting@example.test',
    'Maya Chencreated@example.test',
    'Zoe Park',
  ])
  const createCall = calls.find(({ path, init }) => path.endsWith('/contacts') && init?.method === 'POST')
  expect(createCall).toBeDefined()
})

test('shows a created contact separately until fresh pagination reaches its API position', async () => {
  const initialContacts = Array.from({ length: 51 }, (_, index) => ({
    ...contact,
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: `Contact ${String(index).padStart(3, '0')}`,
    email: '',
  }))
  const { calls } = mockCrmApi({ initialContacts, contactPageSize: 50 })
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByText('Contact 000')).toBeDefined()
  const detailRequestsBeforeCreate = calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method).length
  fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'Zzz Recently Added' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  expect(await screen.findByRole('heading', { name: 'Recently added' })).toBeDefined()
  expect(screen.getByText('Zzz Recently Added')).toBeDefined()
  expect((screen.getByLabelText('Contact name') as HTMLInputElement).disabled).toBe(false)
  expect((screen.getByLabelText('Email (optional)') as HTMLInputElement).disabled).toBe(false)
  expect(screen.getByRole('button', { name: 'Add contact' }).hasAttribute('disabled')).toBe(false)
  expect(calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method)).toHaveLength(detailRequestsBeforeCreate + 1)

  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))

  const contactsRegion = screen.getByRole('region', { name: 'Contacts' })
  await within(contactsRegion).findByText('Zzz Recently Added')
  expect(screen.queryByRole('heading', { name: 'Recently added' })).toBeNull()
  const contactRows = within(contactsRegion).getAllByRole('listitem')
  expect(contactRows.slice(-3).map((row) => row.textContent)).toEqual([
    'Contact 049',
    'Contact 050',
    'Zzz Recently Added',
  ])
})

test('resets the loaded contact pages and reaches a created contact through new pagination', async () => {
  const initialContacts = ['A', 'B', 'C', 'D', 'F', 'G', 'H'].map((name, index) => ({
    ...contact,
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name,
    email: '',
  }))
  const { calls } = mockCrmApi({ initialContacts, contactPageSize: 2 })
  await renderApplication(`/companies/${companyId}`)

  const contactsRegion = await screen.findByRole('region', { name: 'Contacts' })
  await within(contactsRegion).findByText('A')
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  await within(contactsRegion).findByText('C')
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  await within(contactsRegion).findByText('F')
  expect(within(contactsRegion).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    'A', 'B', 'C', 'D', 'F', 'G',
  ])
  const detailReadsBeforeCreate = calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method).length

  fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'E' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  expect(await screen.findByRole('heading', { name: 'Recently added' })).toBeDefined()
  const recentRegion = screen.getByRole('region', { name: 'Recently added' })
  expect(within(recentRegion).getByText('E')).toBeDefined()
  await waitFor(() => {
    expect(within(contactsRegion).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['A', 'B'])
  })
  expect(within(recentRegion).getByText('E')).toBeDefined()
  const detailReads = calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method)
  expect(detailReads).toHaveLength(detailReadsBeforeCreate + 1)
  const refreshedFirstPage = new URL(detailReads.at(-1)!.path, 'http://crm.test')
  expect(refreshedFirstPage.searchParams.has('cursor')).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  await within(contactsRegion).findByText('C')
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))

  await waitFor(() => {
    expect(screen.queryByRole('heading', { name: 'Recently added' })).toBeNull()
    expect(within(contactsRegion).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      'A', 'B', 'C', 'D', 'E', 'F',
    ])
  })
  expect(within(contactsRegion).getAllByText('E')).toHaveLength(1)
})

test('ignores an in-flight old-cursor response after a create resets the list', async () => {
  const pendingContact = deferred<Response>()
  const pendingPage = deferred<Response>()
  const secondContact = { ...contact, id: '00000000-0000-4000-8000-000000000002', name: 'B', email: '' }
  const thirdContact = { ...contact, id: '00000000-0000-4000-8000-000000000003', name: 'C', email: '' }
  const createdContact = { ...contact, id: '00000000-0000-4000-8000-000000000004', name: 'Z', email: '' }
  const { calls } = mockCrmApi({
    initialContacts: [{ ...contact, name: 'A', email: '' }, secondContact, thirdContact],
    contactPageSize: 1,
    contactPostResponse: pendingContact.promise,
    contactPageResponse: pendingPage.promise,
  })
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByText('A')).toBeDefined()
  fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'Z' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  await screen.findByRole('button', { name: 'Adding contact…' })
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  await waitFor(() => {
    expect(calls.some(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) &&
      new URL(path, 'http://crm.test').searchParams.has('cursor') && !init?.method)).toBe(true)
  })
  const oldCursorRead = calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) &&
    new URL(path, 'http://crm.test').searchParams.has('cursor') && !init?.method).at(-1)
  expect(oldCursorRead?.init?.signal).toBeInstanceOf(AbortSignal)

  await act(async () => {
    pendingContact.resolve(Response.json({ contact: createdContact }, { status: 201 }))
    await pendingContact.promise
  })
  expect(await screen.findByRole('heading', { name: 'Recently added' })).toBeDefined()
  expect(oldCursorRead?.init?.signal?.aborted).toBe(true)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Load more contacts' })).toBeDefined())

  await act(async () => {
    pendingPage.resolve(Response.json({
      company: { id: companyId, name: 'Northstar Fieldworks', createdAt: companyTimestamp, updatedAt: companyTimestamp },
      contacts: [secondContact],
      nextCursor: '2',
    }))
    await pendingPage.promise
  })
  const contactsRegion = screen.getByRole('region', { name: 'Contacts' })
  expect(within(contactsRegion).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['A'])

  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  expect(await within(contactsRegion).findByText('B')).toBeDefined()
  expect(within(contactsRegion).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['A', 'B'])
})

test('does not update the new company after the first-page refresh completes', async () => {
  const pendingRefresh = deferred<Response>()
  const { calls } = mockCrmApi({ contactRefreshResponse: pendingRefresh.promise, includeSecondCompany: true })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'New contact' } })
  const detailReadsBeforeCreate = calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method).length
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect(await screen.findByRole('heading', { name: 'Recently added' })).toBeDefined()
  await waitFor(() => {
    expect(calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method))
      .toHaveLength(detailReadsBeforeCreate + 1)
  })
  const refreshRead = calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method).at(-1)
  const refreshSignal = refreshRead?.init?.signal
  expect(refreshSignal).toBeInstanceOf(AbortSignal)

  window.history.pushState(null, '', `/companies/${secondCompanyId}`)
  window.dispatchEvent(new PopStateEvent('popstate'))
  expect(await screen.findByRole('heading', { name: 'Wayfarer Analytics' })).toBeDefined()
  expect(refreshSignal?.aborted).toBe(true)

  await act(async () => {
    pendingRefresh.resolve(Response.json({
      company: { id: companyId, name: 'Northstar Fieldworks', createdAt: companyTimestamp, updatedAt: companyTimestamp },
      contacts: [{ ...contact, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0', name: 'New contact', email: '' }],
      nextCursor: null,
    }))
    await pendingRefresh.promise
  })
  expect(screen.getByRole('heading', { name: 'Wayfarer Analytics' })).toBeDefined()
  expect(screen.queryByText('New contact')).toBeNull()
  expect(calls.filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method))
    .toHaveLength(detailReadsBeforeCreate + 1)
})

test('keeps the API collation when a new contact changes mixed-case ordering', async () => {
  const { calls } = mockCrmApi({
    initialContacts: [
      { ...contact, id: '00000000-0000-4000-8000-000000000001', name: 'alpha', email: '' },
      { ...contact, id: '00000000-0000-4000-8000-000000000002', name: 'Beta', email: '' },
    ],
    contactNameCompare: (left, right) => left < right ? -1 : left > right ? 1 : 0,
  })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Alpha' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  await waitFor(() => {
    expect(within(screen.getByRole('list')).getAllByRole('listitem').map((row) => row.textContent))
      .toEqual(['Alpha', 'Beta', 'alpha'])
  })
  expect(calls.filter(({ path, init }) => path.includes(`/api/companies/${companyId}`) && !init?.method).length)
    .toBeGreaterThan(1)
})

test('reports when a contact is added but its list cannot be refreshed', async () => {
  mockCrmApi({ failContactRefresh: true })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'New contact' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Contact added, but the contacts could not be refreshed. Refresh the page to see the latest list.',
  )
  expect(screen.getByText('New contact')).toBeDefined()
  expect((screen.getByLabelText('Contact name') as HTMLInputElement).value).toBe('')
  expect(screen.queryByText('Contact could not be added. Check your connection and the contact details.'))
    .toBeNull()
})

test('re-enables the contact form while the post-save refresh is still pending', async () => {
  const pendingRefresh = deferred<Response>()
  const initialContacts = Array.from({ length: 51 }, (_, index) => ({
    ...contact,
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: `Contact ${String(index).padStart(3, '0')}`,
    email: '',
  }))
  mockCrmApi({ contactRefreshResponse: pendingRefresh.promise, initialContacts, contactPageSize: 50 })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  expect(await screen.findByRole('heading', { name: 'Recently added' })).toBeDefined()
  expect(screen.getByText('Ari Rowan')).toBeDefined()
  expect((screen.getByLabelText('Contact name') as HTMLInputElement).disabled).toBe(false)
  expect((screen.getByLabelText('Email (optional)') as HTMLInputElement).disabled).toBe(false)
  expect(screen.getByRole('button', { name: 'Add contact' }).hasAttribute('disabled')).toBe(false)
  expect((screen.getByRole('button', { name: 'Refreshing contacts…' }) as HTMLButtonElement).disabled).toBe(true)

  await act(async () => {
    pendingRefresh.resolve(Response.json({
      company: { id: companyId, name: 'Northstar Fieldworks', createdAt: companyTimestamp, updatedAt: companyTimestamp },
      contacts: [
        { ...contact, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0', name: 'Ari Rowan', email: '' },
        ...initialContacts.slice(0, 49),
      ],
      nextCursor: '50',
    }))
    await pendingRefresh.promise
  })
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Recently added' })).toBeNull())
  expect(within(screen.getByRole('region', { name: 'Contacts' })).getByText('Ari Rowan')).toBeDefined()
})

test('keeps contact order after adding a contact and loading later pages', async () => {
  mockCrmApi({
    initialContacts: [
      { ...contact, id: '00000000-0000-4000-8000-000000000003', name: 'Zoe Park', email: '' },
      { ...contact, id: '00000000-0000-4000-8000-000000000002', name: 'Ari Rowan', email: '' },
    ],
    contactPageSize: 1,
  })
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByText('Ari Rowan')).toBeDefined()
  fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'Maya Chen' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect(await screen.findByText('Maya Chen')).toBeDefined()
  expect(screen.queryByText('Zoe Park')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  expect(await screen.findByText('Maya Chen')).toBeDefined()
  expect(screen.queryByText('Zoe Park')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  expect(await screen.findByText('Zoe Park')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Load more contacts' })).toBeNull()

  const rows = within(screen.getByRole('list')).getAllByRole('listitem')
  expect(rows.map((row) => row.textContent)).toEqual(['Ari Rowan', 'Maya Chen', 'Zoe Park'])
})

test('keeps the current contacts and load-more action when pagination fails', async () => {
  const secondContact = { ...contact, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0', name: 'Zoe Park' }
  mockCrmApi({
    initialContacts: [{ ...contact, name: 'Ari Rowan' }, secondContact],
    contactPageSize: 1,
    failContactPage: true,
  })
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByText('Ari Rowan')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe('More contacts could not be loaded. Select Load more contacts to continue.')
  expect(alert.textContent).not.toMatch(/try again|retry/iu)
  expect(screen.getByText('Ari Rowan')).toBeDefined()
  expect(screen.queryByText('Zoe Park')).toBeNull()
  expect(screen.getByRole('button', { name: 'Load more contacts' })).toBeDefined()
})

test('clears a rejected contact cursor and directs the user to refresh the first page', async () => {
  const secondContact = { ...contact, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0', name: 'Zoe Park' }
  mockCrmApi({
    initialContacts: [{ ...contact, name: 'Ari Rowan' }, secondContact],
    contactPageSize: 1,
    contactPageResponse: Promise.resolve(Response.json({ error: 'Invalid pagination cursor' }, { status: 400 })),
  })
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByText('Ari Rowan')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))

  expect(await screen.findByText(
    'Contact pagination is out of date. Refresh the page to restart from the first page.',
  )).toBeDefined()
  expect(screen.getByText('Ari Rowan')).toBeDefined()
  expect(screen.queryByText('Zoe Park')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Load more contacts' })).toBeNull()
})

test('keeps contact and pagination errors independent', async () => {
  const secondContact = {
    ...contact,
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Zoe Park',
    email: '',
  }
  mockCrmApi({
    initialContacts: [{ ...contact, name: 'Ari Rowan' }, secondContact],
    contactPageSize: 1,
    failContactRefresh: true,
    contactPostFailures: 1,
  })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Maya Chen' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect((await screen.findByRole('alert')).textContent)
    .toBe('Contact could not be added. Check your connection and the contact details.')

  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
    'Contact could not be added. Check your connection and the contact details.',
    'More contacts could not be loaded. Select Load more contacts to continue.',
  ])

  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect(await screen.findByText('Maya Chen')).toBeDefined()
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
    'More contacts could not be loaded. Select Load more contacts to continue.',
    'Contact added, but the contacts could not be refreshed. Refresh the page to see the latest list.',
  ])
})

test('reuses a contact create key when retrying the same draft after an error', async () => {
  const { calls } = mockCrmApi({ contactPostFailures: 1 })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'ari.rowan@example.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe('Contact could not be added. Check your connection and the contact details.')
  expect(alert.textContent).not.toMatch(/try again|retry/iu)

  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect(await screen.findByText('Ari Rowan')).toBeDefined()
  const keys = calls
    .filter(({ path, init }) => path.endsWith('/contacts') && init?.method === 'POST')
    .map(({ init }) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(keys[0]).not.toBeNull()
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/iu)
  expect(keys[1]).toBe(keys[0])
})

test('keeps a pending contact save scoped to the company where it started', async () => {
  const pendingContact = deferred<Response>()
  mockCrmApi({ contactPostResponse: pendingContact.promise, includeSecondCompany: true })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Adding contact…' })).toBeDefined())

  window.history.pushState(null, '', `/companies/${secondCompanyId}`)
  window.dispatchEvent(new PopStateEvent('popstate'))
  expect(await screen.findByRole('heading', { name: 'Wayfarer Analytics' })).toBeDefined()
  expect((screen.getByLabelText('Contact name') as HTMLInputElement).disabled).toBe(false)

  pendingContact.resolve(Response.json({ contact }, { status: 201 }))
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Wayfarer Analytics' })).toBeDefined())
  expect(screen.queryByText('Ari Rowan')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('does not duplicate a contact loaded while its create response is pending', async () => {
  const pendingContact = deferred<Response>()
  const existingContact = { ...contact, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0', name: 'Maya Chen' }
  mockCrmApi({
    initialContacts: [{ ...contact, name: 'Ari Rowan' }, existingContact],
    contactPageSize: 1,
    contactPostResponse: pendingContact.promise,
  })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Maya Chen' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Adding contact…' })).toBeDefined())
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  expect(await screen.findByText('Maya Chen')).toBeDefined()

  await act(async () => {
    pendingContact.resolve(Response.json({ contact: existingContact }, { status: 201 }))
    await pendingContact.promise
  })
  expect(screen.getAllByText('Maya Chen')).toHaveLength(1)
})

test('removes earlier saved contacts from Recently added after overlapping creates', async () => {
  const pendingFirstRefresh = deferred<Response>()
  const firstSavedContact = { ...contact, id: '00000000-0000-4000-8000-000000000001', name: 'Ari Rowan', email: '' }
  const secondSavedContact = { ...contact, id: '00000000-0000-4000-8000-000000000002', name: 'Zoe Park', email: '' }
  const { calls } = mockCrmApi({
    contactPageSize: 1,
    contactRefreshResponse: pendingFirstRefresh.promise,
    contactPostResponses: [
      Promise.resolve(Response.json({ contact: firstSavedContact }, { status: 201 })),
      Promise.resolve(Response.json({ contact: secondSavedContact }, { status: 201 })),
    ],
  })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect(await screen.findByRole('heading', { name: 'Recently added' })).toBeDefined()
  expect(within(screen.getByRole('region', { name: 'Recently added' })).getByText('Ari Rowan')).toBeDefined()
  await waitFor(() => {
    const firstPostIndex = calls.findIndex(({ path, init }) => path.endsWith('/contacts') && init?.method === 'POST')
    expect(firstPostIndex).toBeGreaterThanOrEqual(0)
    expect(calls.slice(firstPostIndex + 1).some(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method))
      .toBe(true)
  })

  fireEvent.change(screen.getByLabelText('Contact name'), { target: { value: 'Zoe Park' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  const firstPostIndex = calls.findIndex(({ path, init }) => path.endsWith('/contacts') && init?.method === 'POST')
  await waitFor(() => {
    expect(calls.slice(firstPostIndex + 1).some(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method))
      .toBe(true)
  })
  const firstRefresh = calls.slice(firstPostIndex + 1)
    .filter(({ path, init }) => path.startsWith(`/api/companies/${companyId}`) && !init?.method)[0]
  expect(firstRefresh?.init?.signal).toBeInstanceOf(AbortSignal)
  const contactsRegion = screen.getByRole('region', { name: 'Contacts' })
  const recentRegion = screen.getByRole('region', { name: 'Recently added' })
  expect(await within(contactsRegion).findByText('Ari Rowan')).toBeDefined()
  expect(await within(recentRegion).findByText('Zoe Park')).toBeDefined()
  expect(within(recentRegion).queryByText('Ari Rowan')).toBeNull()
  expect(firstRefresh?.init?.signal?.aborted).toBe(true)

  await act(async () => {
    pendingFirstRefresh.resolve(Response.json({
      company: { id: companyId, name: 'Northstar Fieldworks', createdAt: companyTimestamp, updatedAt: companyTimestamp },
      contacts: [firstSavedContact],
      nextCursor: null,
    }))
    await pendingFirstRefresh.promise
  })
  expect(within(contactsRegion).getAllByText('Ari Rowan')).toHaveLength(1)
  expect(within(recentRegion).queryByText('Ari Rowan')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  expect(await within(contactsRegion).findByText('Zoe Park')).toBeDefined()
  expect(screen.queryByRole('heading', { name: 'Recently added' })).toBeNull()
})

test('disables contact fields while the save is pending', async () => {
  const pendingContact = deferred<Response>()
  mockCrmApi({ contactPostResponse: pendingContact.promise })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'ari.rowan@example.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  await waitFor(() => expect(screen.getByRole('button', { name: 'Adding contact…' })).toBeDefined())
  expect((screen.getByLabelText('Contact name') as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByLabelText(/Email/) as HTMLInputElement).disabled).toBe(true)

  pendingContact.resolve(Response.json({ contact }, { status: 201 }))
  expect(await screen.findByText('Ari Rowan')).toBeDefined()
})

test('clears the previous company when the next detail route cannot be loaded', async () => {
  mockCrmApi()
  await renderApplication(`/companies/${companyId}`)
  expect(await screen.findByRole('heading', { name: 'Northstar Fieldworks' })).toBeDefined()

  window.history.pushState(null, '', '/companies/c28c6112-078a-4d5a-a304-3e8fb8d72fc1')
  window.dispatchEvent(new PopStateEvent('popstate'))

  expect(await screen.findByRole('alert')).toBeDefined()
  expect(screen.queryByRole('heading', { name: 'Northstar Fieldworks' })).toBeNull()
  expect(screen.queryByLabelText('Contact name')).toBeNull()
})
