import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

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
  // Keep RTL's real renderer and capture only the entry point's render call.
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

test('creates the first administrator through the application setup route', async () => {
  const admin = { id: 'admin-1', email: 'first-admin@example.test', displayName: 'First Administrator', role: 'admin' }
  const password = 'temporary-setup-password'
  let setupRequired = true
  let submittedForm = false

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === '/api/setup/status') return Response.json({ required: setupRequired })
    if (input === '/api/auth/csrf') return Response.json({ token: 'setup-csrf-token' })
    if (input === '/api/setup/admin' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      submittedForm = body.email === admin.email && body.displayName === admin.displayName &&
        body.password === password && new Headers(init.headers).get('X-CSRF-Token') === 'setup-csrf-token'
      setupRequired = false
      return Response.json({ user: admin }, { status: 201 })
    }
    if (input === '/api/auth/me') {
      return setupRequired
        ? Response.json({ error: 'Authentication required' }, { status: 401 })
        : Response.json({ user: admin })
    }
    if (input === '/api/admin/users') return Response.json({ users: [] })
    throw new Error(`Unexpected request: ${String(input)}`)
  }))

  await renderApplication('/setup')

  expect(await screen.findByRole('heading', { name: /create (the |your )?first administrator/i })).toBeDefined()

  fireEvent.change(screen.getByLabelText('Email'), { target: { value: admin.email } })
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: admin.displayName } })
  const passwordField = screen.getByLabelText<HTMLInputElement>('Password')
  fireEvent.change(passwordField, { target: { value: password } })
  expect(passwordField.value === password).toBe(true)

  let passwordClearedAtNavigation = false
  for (const method of ['pushState', 'replaceState'] as const) {
    const updateHistory = window.history[method].bind(window.history)
    vi.spyOn(window.history, method).mockImplementation((data, unused, url) => {
      if (url && new URL(url, window.location.origin).pathname === '/admin/users') {
        passwordClearedAtNavigation = passwordField.isConnected && passwordField.value === ''
      }
      updateHistory(data, unused, url)
    })
  }

  fireEvent.click(screen.getByRole('button', { name: /create administrator/i }))

  await waitFor(() => expect(window.location.pathname).toBe('/admin/users'))
  expect(await screen.findByRole('heading', { name: 'Manage users' })).toBeDefined()
  expect(submittedForm).toBe(true)
  expect(passwordClearedAtNavigation, 'the password field is empty before leaving setup').toBe(true)

  window.history.pushState(null, '', '/setup')
  window.dispatchEvent(new PopStateEvent('popstate'))
  await waitFor(() => expect(window.location.pathname).toBe('/login'))
  expect(screen.queryByText('Opening your workspace…')).toBeNull()
})

test('routes a direct setup visit to sign-in after setup is complete', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/setup/status') return Response.json({ required: false })
    if (input === '/api/auth/me') return Response.json({ error: 'Authentication required' }, { status: 401 })
    throw new Error(`Unexpected request: ${String(input)}`)
  }))

  await renderApplication('/setup')

  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined()
  expect(window.location.pathname === '/login', 'completed setup redirects directly to sign-in').toBe(true)
})

test('explains an unavailable setup check and does not show a retry action', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Unavailable')))

  await renderApplication('/setup')

  expect(await screen.findByRole('heading', { name: 'Setup unavailable' })).toBeDefined()
  expect(document.title).toBe('Setup unavailable | Quality Engineering Lab')
  expect(screen.getByText("We couldn't check whether workspace setup is required. Refresh the page before continuing.")).toBeDefined()
  expect(screen.queryByRole('button', { name: /try again|retry/iu })).toBeNull()
})

test('keeps setup open after a conflict if no administrator exists', async () => {
  let setupStatusCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === '/api/setup/status') {
      setupStatusCalls += 1
      return Response.json({ required: true }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (input === '/api/auth/csrf') return Response.json({ token: 'setup-csrf-token' })
    if (input === '/api/setup/admin' && init?.method === 'POST') {
      return Response.json({ error: 'Setup could not be completed.' }, { status: 409 })
    }
    throw new Error(`Unexpected request: ${String(input)}`)
  }))

  await renderApplication('/setup')
  expect(await screen.findByRole('heading', { name: /create (the |your )?first administrator/i })).toBeDefined()
  const statusCallsBeforeSubmit = setupStatusCalls

  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'legacy@example.test' } })
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Administrator' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long-enough-test-password' } })
  fireEvent.click(screen.getByRole('button', { name: /create administrator/i }))

  expect(await screen.findByRole('alert')).toBeDefined()
  expect(screen.getByRole('alert').textContent).toBe('Setup could not be completed. Check the details you entered.')
  expect(window.location.pathname === '/setup', 'an open setup flow remains on its form').toBe(true)
  expect(setupStatusCalls > statusCallsBeforeSubmit, 'the UI rechecks whether setup is complete').toBe(true)
  expect(screen.getByRole('heading', { name: /create (the |your )?first administrator/i })).toBeDefined()
})

test('clears the password before routing to sign-in when another request completed setup', async () => {
  let setupRequired = true
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === '/api/setup/status') {
      return Response.json({ required: setupRequired }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (input === '/api/auth/csrf') return Response.json({ token: 'setup-csrf-token' })
    if (input === '/api/setup/admin' && init?.method === 'POST') {
      setupRequired = false
      return Response.json({ error: 'Setup could not be completed.' }, { status: 409 })
    }
    if (input === '/api/auth/me') return Response.json({ error: 'Authentication required' }, { status: 401 })
    throw new Error(`Unexpected request: ${String(input)}`)
  }))

  await renderApplication('/setup')
  expect(await screen.findByRole('heading', { name: /create (the |your )?first administrator/i })).toBeDefined()
  const passwordField = screen.getByLabelText<HTMLInputElement>('Password')
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'candidate@example.test' } })
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Candidate' } })
  fireEvent.change(passwordField, { target: { value: 'long-enough-test-password' } })

  let passwordClearedAtNavigation = false
  const updateHistory = window.history.replaceState.bind(window.history)
  vi.spyOn(window.history, 'replaceState').mockImplementation((data, unused, url) => {
    if (url && new URL(url, window.location.origin).pathname === '/login') {
      passwordClearedAtNavigation = passwordField.isConnected && passwordField.value === ''
    }
    updateHistory(data, unused, url)
  })

  fireEvent.click(screen.getByRole('button', { name: /create administrator/i }))

  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined()
  expect(window.location.pathname).toBe('/login')
  expect(passwordClearedAtNavigation, 'a losing setup request clears its password before redirecting').toBe(true)
})
