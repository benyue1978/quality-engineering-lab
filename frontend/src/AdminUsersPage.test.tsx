import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { AdminUsersPage } from './AdminUsersPage'
import { AuthProvider } from './auth/AuthProvider'

const administrator = {
  id: 'admin-1', email: 'admin@example.test', displayName: 'Administrator', role: 'admin' as const,
}

type ManagedUser = {
  id: string
  email: string
  displayName: string
  role: 'user' | 'admin'
  status: 'active' | 'deactivated'
  createdAt: string
  updatedAt: string
  deactivatedAt: string | null
}

const managedUser: ManagedUser = {
  id: 'user-2',
  email: 'managed@example.test',
  displayName: 'Managed User',
  role: 'user',
  status: 'active',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-03T14:30:00.000Z',
  deactivatedAt: null,
}

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status })
}

function createApi(initialUsers = [managedUser], role: 'user' | 'admin' = 'admin') {
  let users = [...initialUsers]
  const fetchApi = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    if (path === '/api/auth/me') {
      return role === 'admin'
        ? jsonResponse({ user: administrator })
        : jsonResponse({ user: { ...administrator, role: 'user' } })
    }
    if (path === '/api/admin/users' && !init?.method) {
      return jsonResponse({ users })
    }
    if (path === '/api/auth/csrf') return jsonResponse({ token: 'test-csrf' })

    const method = init?.method ?? 'GET'
    const payload = init?.body ? JSON.parse(String(init.body)) as Record<string, string> : {}
    if (path === '/api/admin/users' && method === 'POST') {
      const now = new Date().toISOString()
      const created: ManagedUser = {
        id: 'user-3', email: payload.email, displayName: payload.displayName,
        role: (payload.role as ManagedUser['role'] | undefined) ?? 'user', status: 'active',
        createdAt: now, updatedAt: now, deactivatedAt: null,
      }
      users = [...users, created]
      return jsonResponse({ user: created }, 201)
    }

    const id = path.match(/^\/api\/admin\/users\/([^/]+)/)?.[1]
    const suffix = path.slice(`/api/admin/users/${id ?? ''}`.length)
    if (id && method === 'PATCH') {
      users = users.map((user) => user.id === id ? { ...user, ...payload, updatedAt: new Date().toISOString() } : user)
      return jsonResponse({ user: users.find((user) => user.id === id) })
    }
    if (id && method === 'POST' && (suffix === '/deactivate' || suffix === '/reactivate')) {
      users = users.map((user) => user.id === id ? {
        ...user,
        status: suffix === '/deactivate' ? 'deactivated' : 'active',
        deactivatedAt: suffix === '/deactivate' ? new Date().toISOString() : null,
        updatedAt: new Date().toISOString(),
      } : user)
      return jsonResponse({ user: users.find((user) => user.id === id) })
    }
    return jsonResponse({ error: 'Unexpected request' }, 500)
  })
  return fetchApi
}

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <AdminUsersPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('lists users with created and updated timestamps and no credential fields', async () => {
  const fetchApi = createApi()
  vi.stubGlobal('fetch', fetchApi)
  const { container } = renderPage()

  expect(await screen.findByRole('heading', { name: 'Manage users' })).toBeDefined()
  expect(screen.getByRole('main').id).toBe('admin-users-main')
  expect(screen.getByRole('link', { name: 'Skip to main content' }).getAttribute('href')).toBe('#admin-users-main')
  expect(await screen.findByText('Managed User')).toBeDefined()
  expect(screen.getByRole('columnheader', { name: 'Created' })).toBeDefined()
  expect(screen.getByRole('columnheader', { name: 'Updated' })).toBeDefined()
  expect(container.querySelector(`time[datetime="${managedUser.createdAt}"]`)).toBeTruthy()
  expect(container.querySelector(`time[datetime="${managedUser.updatedAt}"]`)).toBeTruthy()
  expect(container.textContent).not.toMatch(/passwordHash|password_hash/iu)
  const firstUserRow = container.querySelector('tbody tr')
  expect(Array.from(firstUserRow?.querySelectorAll('td') ?? []).map((cell) => cell.getAttribute('data-label')))
    .toEqual(['User', 'Role', 'Status', 'Created', 'Updated', 'Actions'])
  expect(firstUserRow?.querySelector('td[data-label="User"] > .user-identity')).toBeTruthy()
  expect(firstUserRow?.querySelector('td[data-label="Actions"] > .user-action-buttons')).toBeTruthy()
})

test('creates a user and clears the initial password form', async () => {
  const fetchApi = createApi([])
  vi.stubGlobal('fetch', fetchApi)
  renderPage()

  fireEvent.click(await screen.findByRole('button', { name: 'Create user' }))
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'New User' } })
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.test' } })
  fireEvent.change(screen.getByLabelText('Initial password'), { target: { value: 'long-initial-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

  expect(await screen.findByText('New User')).toBeDefined()
  await waitFor(() => expect(fetchApi).toHaveBeenCalledWith('/api/admin/users', expect.objectContaining({
    method: 'POST',
    headers: expect.objectContaining({ 'X-CSRF-Token': 'test-csrf' }),
  })))
  expect(fetchApi.mock.calls.some(([path, init]) => path === '/api/admin/users' && init?.method === 'POST'
    && String(init.body).includes('long-initial-password'))).toBe(true)
  expect(screen.queryByLabelText('Initial password')).toBeNull()
  expect(screen.queryByText('long-initial-password')).toBeNull()
})

test('edits profile fields and role, then deactivates and reactivates an account', async () => {
  const fetchApi = createApi()
  vi.stubGlobal('fetch', fetchApi)
  renderPage()

  let row = await screen.findByRole('row', { name: /managed@example\.test/iu })
  fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Updated User' } })
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'updated@example.test' } })
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'admin' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('Updated User')).toBeDefined()
  expect(fetchApi.mock.calls.some(([path, init]) => path === `/api/admin/users/${managedUser.id}` && init?.method === 'PATCH')).toBe(true)

  row = screen.getByRole('row', { name: /updated@example\.test/iu })
  fireEvent.click(within(row).getByRole('button', { name: 'Deactivate' }))
  expect(await screen.findByText('deactivated')).toBeDefined()
  const deactivationCall = fetchApi.mock.calls.find(([path, init]) => String(path) === `/api/admin/users/${managedUser.id}/deactivate` && init?.method === 'POST')
  expect(deactivationCall?.[1]?.headers).toMatchObject({ 'X-CSRF-Token': 'test-csrf' })
  expect(deactivationCall?.[1]?.headers).not.toHaveProperty('Content-Type')
  expect(deactivationCall?.[1]?.body).toBeUndefined()
  row = screen.getByRole('row', { name: /updated@example\.test/iu })
  fireEvent.click(within(row).getByRole('button', { name: 'Reactivate' }))
  await waitFor(() => expect(screen.getByRole('row', { name: /updated@example\.test/iu }).textContent).toContain('active'))
})

test('denies direct access to non-administrators and reports load failures', async () => {
  vi.stubGlobal('fetch', createApi([managedUser], 'user'))
  renderPage()
  expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeDefined()

  cleanup()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input) === '/api/auth/me'
    ? jsonResponse({ user: administrator })
    : jsonResponse({ error: 'Unavailable' }, 503)))
  renderPage()
  expect((await screen.findByRole('alert')).textContent)
    .toBe('Users could not be loaded. Refresh the page to reload the user list.')
  expect(screen.queryByText('0 accounts')).toBeNull()
  expect(screen.queryByText('No accounts yet. Create the first user to get started.')).toBeNull()
  expect(screen.queryByRole('button', { name: /try again|retry/iu })).toBeNull()
})

test('explains a failed account save while keeping the form open', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    if (path === '/api/auth/me') return jsonResponse({ user: administrator })
    if (path === '/api/admin/users' && !init?.method) return jsonResponse({ users: [] })
    if (path === '/api/auth/csrf') return jsonResponse({ token: 'test-csrf' })
    if (path === '/api/admin/users' && init?.method === 'POST') return jsonResponse({ error: 'Unavailable' }, 503)
    throw new Error(`Unexpected request: ${path}`)
  }))
  renderPage()

  fireEvent.click(await screen.findByRole('button', { name: 'Create user' }))
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'New User' } })
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.test' } })
  fireEvent.change(screen.getByLabelText('Initial password'), { target: { value: 'long-initial-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

  expect((await screen.findByRole('alert')).textContent)
    .toBe('User changes could not be saved. Check the details and use the form action to submit the changes.')
  expect(screen.getByRole('heading', { name: 'Create user' })).toBeDefined()
})

test('explains a failed status change without changing the displayed account status', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input)
    if (path === '/api/auth/me') return jsonResponse({ user: administrator })
    if (path === '/api/admin/users') return jsonResponse({ users: [managedUser] })
    if (path === '/api/auth/csrf') return jsonResponse({ token: 'test-csrf' })
    if (path === `/api/admin/users/${managedUser.id}/deactivate`) return jsonResponse({ error: 'Unavailable' }, 503)
    throw new Error(`Unexpected request: ${path}`)
  }))
  renderPage()

  const row = await screen.findByRole('row', { name: /managed@example\.test/iu })
  fireEvent.click(within(row).getByRole('button', { name: 'Deactivate' }))

  expect((await screen.findByRole('alert')).textContent)
    .toBe('User status could not be changed. Refresh the user list to confirm the current status.')
  const statusCell = within(screen.getByRole('row', { name: /managed@example\.test/iu })).getByRole('cell', { name: 'active' })
  expect(statusCell.textContent).toBe('active')
})
