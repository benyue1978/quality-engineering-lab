import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

const user = {
  id: '6d535e73-1805-4311-953f-a894c0f4ddf2',
  email: 'first-admin@example.test',
  displayName: 'First Administrator',
  role: 'admin',
}
const companyId = '3b1520c7-30aa-4222-9963-b62c8da65dd6'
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

function mockCrmApi({ failList = false }: { failList?: boolean } = {}) {
  const companies = [{
    id: companyId,
    name: 'Northstar Fieldworks',
    contactCount: 0,
    createdAt: companyTimestamp,
    updatedAt: companyTimestamp,
  }]
  const contacts: typeof contact[] = []
  const calls: Array<{ path: string; init?: RequestInit }> = []

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    calls.push({ path, init })
    if (path === '/api/setup/status') return Response.json({ required: false })
    if (path === '/api/auth/me') return Response.json({ user })
    if (path === '/api/auth/csrf') return Response.json({ token: 'crm-csrf-token' })
    if (path === '/api/companies' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string }
      const created = { ...companies[0], id: 'f13eb6d6-17b8-4861-93bf-8abfab5022ce', name: body.name }
      companies.push(created)
      return Response.json({ company: created }, { status: 201 })
    }
    if (path === '/api/companies') {
      if (failList) return Response.json({ error: 'Internal Server Error' }, { status: 500 })
      return Response.json({ companies })
    }
    if (path === `/api/companies/${companyId}/contacts` && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string; email?: string }
      const created = { ...contact, ...body, id: 'd9b57bd3-f144-4e58-87d2-50edc9f2b5d0' }
      contacts.push(created)
      return Response.json({ contact: created }, { status: 201 })
    }
    if (path === `/api/companies/${companyId}`) {
      return Response.json({
        company: { id: companyId, name: 'Northstar Fieldworks', createdAt: companyTimestamp, updatedAt: companyTimestamp },
        contacts,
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
    JSON.parse(String(init.body)).name === 'Redwood Research Group',
  )).toBe(true))
})

test('shows a failed company list without presenting it as empty', async () => {
  mockCrmApi({ failList: true })
  await renderApplication('/companies')

  expect((await screen.findByRole('alert')).textContent).toContain('Companies could not be loaded.')
  expect(await screen.findByText('Company list unavailable.')).toBeDefined()
  expect(screen.queryByText(/No companies yet/)).toBeNull()
})

test('shows company contacts and adds one through the nested detail route', async () => {
  mockCrmApi()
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
})

test('clears the previous company when the next detail route cannot be loaded', async () => {
  mockCrmApi()
  await renderApplication(`/companies/${companyId}`)
  expect(await screen.findByRole('heading', { name: 'Northstar Fieldworks' })).toBeDefined()

  window.history.pushState(null, '', '/companies/8ea7123b-c763-4c9b-b8a1-bf55ab8b93d4')
  window.dispatchEvent(new PopStateEvent('popstate'))

  expect(await screen.findByRole('alert')).toBeDefined()
  expect(screen.queryByRole('heading', { name: 'Northstar Fieldworks' })).toBeNull()
  expect(screen.queryByLabelText('Contact name')).toBeNull()
})
