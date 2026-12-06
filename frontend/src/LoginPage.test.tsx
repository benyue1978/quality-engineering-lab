import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { AuthProvider } from './auth/AuthProvider'
import { LoginPage } from './LoginPage'

const demoUser = { id: 'user-17', email: 'demo@example.test', displayName: 'Demo User', role: 'user' as const }

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status })
}

function renderLoginPage() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <LoginPage />
      </AuthProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('shows the sign-in form after the current session is rejected', async () => {
  const fetchApi = vi.fn().mockResolvedValue(jsonResponse({ error: 'Authentication required' }, 401))
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()

  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined()
  expect(screen.getByRole('textbox', { name: 'Email' })).toBeDefined()
  expect(screen.getByLabelText('Password')).toBeDefined()
  expect(fetchApi).toHaveBeenCalledWith('/api/auth/me', expect.objectContaining({
    credentials: 'same-origin',
    cache: 'no-store',
  }))
})

test('shows a refresh instruction instead of a retry button when session status is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Unavailable')))

  renderLoginPage()

  expect(await screen.findByRole('heading', { name: 'Session unavailable' })).toBeDefined()
  expect(screen.getByText("We couldn't check your session. Refresh the page to check your account status.")).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

test('keeps the sign-in request pending and disables duplicate submission', async () => {
  let finishLogin!: (response: Response) => void
  const loginResponse = new Promise<Response>((resolve) => { finishLogin = resolve })
  const fetchApi = vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/auth/me') return jsonResponse({ error: 'Authentication required' }, 401)
    if (input === '/api/auth/csrf') return jsonResponse({ token: 'csrf-token' })
    if (input === '/api/auth/login') return loginResponse
    throw new Error(`Unexpected request: ${String(input)}`)
  })
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()
  fireEvent.change(await screen.findByRole('textbox', { name: 'Email' }), {
    target: { value: demoUser.email },
  })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'temporary-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

  const pendingButton = await screen.findByRole('button', { name: 'Signing in…' })
  expect(pendingButton).toHaveProperty('disabled', true)
  finishLogin(jsonResponse({ user: demoUser }))
  expect(await screen.findByText(demoUser.email)).toBeDefined()
})

test('shows a generic credential error when login is rejected', async () => {
  const fetchApi = vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/auth/me') return jsonResponse({ error: 'Authentication required' }, 401)
    if (input === '/api/auth/csrf') return jsonResponse({ token: 'csrf-token' })
    if (input === '/api/auth/login') return jsonResponse({ error: 'Invalid email or password' }, 401)
    throw new Error(`Unexpected request: ${String(input)}`)
  })
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()
  fireEvent.change(await screen.findByRole('textbox', { name: 'Email' }), {
    target: { value: demoUser.email },
  })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

  expect((await screen.findByRole('alert')).textContent).toBe('Email or password is incorrect.')
  expect(screen.queryByText('Invalid email or password')).toBeNull()
})

test('describes a sign-in service failure without generic retry wording', async () => {
  const fetchApi = vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/auth/me') return jsonResponse({ error: 'Authentication required' }, 401)
    if (input === '/api/auth/csrf') return jsonResponse({ token: 'csrf-token' })
    if (input === '/api/auth/login') return jsonResponse({ error: 'Unavailable' }, 503)
    throw new Error(`Unexpected request: ${String(input)}`)
  })
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()
  fireEvent.change(await screen.findByRole('textbox', { name: 'Email' }), {
    target: { value: demoUser.email },
  })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'temporary-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

  expect((await screen.findByRole('alert')).textContent)
    .toBe('Sign in could not be completed. Check your connection or refresh the page.')
})

test('shows the authenticated user after successful sign-in', async () => {
  const fetchApi = vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/auth/me') return jsonResponse({ error: 'Authentication required' }, 401)
    if (input === '/api/auth/csrf') return jsonResponse({ token: 'csrf-token' })
    if (input === '/api/auth/login') return jsonResponse({ user: demoUser })
    throw new Error(`Unexpected request: ${String(input)}`)
  })
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()
  fireEvent.change(await screen.findByRole('textbox', { name: 'Email' }), {
    target: { value: demoUser.email },
  })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'temporary-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByRole('heading', { name: 'Your account' })).toBeDefined()
  expect(screen.getByText(demoUser.email)).toBeDefined()
  expect(screen.getByRole('main').id).toBe('account-main')
  expect(screen.getByRole('link', { name: 'Skip to main content' }).getAttribute('href')).toBe('#account-main')
  expect(fetchApi).toHaveBeenCalledWith('/api/auth/login', expect.objectContaining({
    method: 'POST',
    credentials: 'same-origin',
    headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-token' }),
  }))
})

test('restores an existing session when the page loads', async () => {
  const fetchApi = vi.fn().mockResolvedValue(jsonResponse({ user: demoUser }))
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()

  expect(await screen.findByText(demoUser.email)).toBeDefined()
  expect(screen.getByRole('heading', { name: 'Your account' })).toBeDefined()
  expect(screen.queryByRole('textbox', { name: 'Email' })).toBeNull()
})

test('signs out through the CSRF-protected API and returns to the form', async () => {
  const fetchApi = vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/auth/me') return jsonResponse({ user: demoUser })
    if (input === '/api/auth/csrf') return jsonResponse({ token: 'csrf-token' })
    if (input === '/api/auth/logout') return new Response(null, { status: 204 })
    throw new Error(`Unexpected request: ${String(input)}`)
  })
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))

  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeDefined()
  await waitFor(() => expect(fetchApi).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({
    method: 'POST',
    credentials: 'same-origin',
    headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-token' }),
  })))
})

test('explains a failed sign-out with a page refresh instruction', async () => {
  const fetchApi = vi.fn(async (input: RequestInfo | URL) => {
    if (input === '/api/auth/me') return jsonResponse({ user: demoUser })
    if (input === '/api/auth/csrf') return jsonResponse({ token: 'csrf-token' })
    if (input === '/api/auth/logout') return jsonResponse({ error: 'Unavailable' }, 503)
    throw new Error(`Unexpected request: ${String(input)}`)
  })
  vi.stubGlobal('fetch', fetchApi)

  renderLoginPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))

  expect((await screen.findByRole('alert')).textContent)
    .toBe('Sign out could not be completed. Refresh the page to check your account status.')
  expect(screen.getByRole('heading', { name: 'Your account' })).toBeDefined()
})

test('shows the management link only for administrators', async () => {
  const admin = { ...demoUser, role: 'admin' as const }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ user: admin })))
  const { unmount } = renderLoginPage()

  expect(await screen.findByRole('link', { name: 'Manage users' })).toBeDefined()
  unmount()
  cleanup()

  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ user: demoUser })))
  renderLoginPage()
  expect(await screen.findByRole('heading', { name: 'Your account' })).toBeDefined()
  expect(screen.queryByRole('link', { name: 'Manage users' })).toBeNull()
})
