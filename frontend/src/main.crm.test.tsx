import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  listResponses = [],
  contactPostResponse,
  includeSecondCompany = false,
  companyPostFailures = 0,
  contactPostFailures = 0,
  companyPageSize = 50,
  contactPageSize = 50,
  initialContacts = [],
}: {
  failList?: boolean
  listResponses?: Array<Response | Promise<Response>>
  contactPostResponse?: Promise<Response>
  includeSecondCompany?: boolean
  companyPostFailures?: number
  contactPostFailures?: number
  companyPageSize?: number
  contactPageSize?: number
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

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    const requestUrl = new URL(path, 'http://crm.test')
    const routePath = requestUrl.pathname
    calls.push({ path, init })
    if (routePath === '/api/setup/status') return Response.json({ required: false })
    if (routePath === '/api/auth/me') return Response.json({ user })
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
      contactPostCount += 1
      if (contactPostResponse) return await contactPostResponse
      const body = JSON.parse(String(init.body)) as { name: string; email?: string }
      const created = { ...contact, ...body, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0' }
      contactsByCompany.get(contactCollectionPath[1])?.push(created)
      return Response.json({ contact: created }, { status: 201 })
    }
    const companyDetailPath = routePath.match(/^\/api\/companies\/([^/]+)$/)
    if (companyDetailPath) {
      const company = companies.find(({ id }) => id === companyDetailPath[1])
      if (!company) return Response.json({ error: 'Not Found' }, { status: 404 })
      const companyContacts = contactsByCompany.get(company.id) ?? []
      const offset = Number(requestUrl.searchParams.get('cursor') ?? 0)
      return Response.json({
        company: { id: company.id, name: company.name, createdAt: companyTimestamp, updatedAt: companyTimestamp },
        contacts: companyContacts.slice(offset, offset + contactPageSize),
        nextCursor: offset + contactPageSize < companyContacts.length ? String(offset + contactPageSize) : null,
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
  expect(await screen.findByText('Northstar Fieldworks')).toBeDefined()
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

test('reuses a company create key when retrying the same draft after an error', async () => {
  const { calls } = mockCrmApi({ companyPostFailures: 1 })
  await renderApplication('/companies')

  const field = await screen.findByLabelText('Company name')
  fireEvent.change(field, { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))
  expect((await screen.findByRole('alert')).textContent).toContain('could not be saved')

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

  expect((await screen.findByRole('alert')).textContent).toContain('Companies could not be loaded.')
  expect(await screen.findByText('Company list unavailable.')).toBeDefined()
  expect(screen.queryByText(/No companies yet/)).toBeNull()
})

test('reloads the complete company list after creating when the initial list failed', async () => {
  const unavailable = () => Response.json({ error: 'Unavailable' }, { status: 500 })
  mockCrmApi({ listResponses: [unavailable(), unavailable()] })
  await renderApplication('/companies')
  expect(await screen.findByText('Company list unavailable.')).toBeDefined()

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
  expect(await screen.findByText('Company list unavailable.')).toBeDefined()

  fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Redwood Research Group' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create company' }))

  expect((await screen.findByRole('alert')).textContent).toContain('Company was saved')
  expect(await screen.findByText('Company list unavailable.')).toBeDefined()
  expect(screen.queryByText('No companies yet. Add the first one above.')).toBeNull()
})

test('shows company contacts and adds one through the nested detail route', async () => {
  const { calls } = mockCrmApi()
  await renderApplication(`/companies/${companyId}`)

  expect(await screen.findByRole('heading', { name: 'Northstar Fieldworks' })).toBeDefined()
  expect(screen.getByText('No contacts yet.')).toBeDefined()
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

test('reuses a contact create key when retrying the same draft after an error', async () => {
  const { calls } = mockCrmApi({ contactPostFailures: 1 })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'ari.rowan@example.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))
  expect((await screen.findByRole('alert')).textContent).toContain('could not be saved')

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
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDefined())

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
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDefined())
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }))
  expect(await screen.findByText('Maya Chen')).toBeDefined()

  await act(async () => {
    pendingContact.resolve(Response.json({ contact: existingContact }, { status: 201 }))
    await pendingContact.promise
  })
  expect(screen.getAllByText('Maya Chen')).toHaveLength(1)
})

test('disables contact fields while the save is pending', async () => {
  const pendingContact = deferred<Response>()
  mockCrmApi({ contactPostResponse: pendingContact.promise })
  await renderApplication(`/companies/${companyId}`)

  fireEvent.change(await screen.findByLabelText('Contact name'), { target: { value: 'Ari Rowan' } })
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'ari.rowan@example.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add contact' }))

  await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDefined())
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
