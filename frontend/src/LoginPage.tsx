import { useState } from 'react'

import { AuthApiError } from './auth/auth-api'
import { useAuth } from './auth/AuthProvider'
import { WorkspaceHeader } from './WorkspaceHeader'

export function LoginPage() {
  const { state, signIn, signOut } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError(null)

    try {
      await signIn(email, password)
      setPassword('')
    } catch (cause) {
      setError(cause instanceof AuthApiError && cause.kind === 'credentials'
        ? 'Email or password is incorrect.'
        : 'Sign in could not be completed. Check your connection or refresh the page.')
      setPassword('')
    } finally {
      setPending(false)
    }
  }

  async function handleSignOut() {
    setPending(true)
    setError(null)
    try {
      await signOut()
      setPassword('')
    } catch {
      setError('Sign out could not be completed. Refresh the page to check your account status.')
    } finally {
      setPending(false)
    }
  }

  if (state.status === 'signed-in') {
    return (
      <div className="account-workspace-page">
        <WorkspaceHeader activePage="account" />
        <main className="account-main" id="account-main" tabIndex={-1}>
          <header className="account-heading">
            <h1>Your account</h1>
            <p>Account details and access.</p>
          </header>
          <section className="account-section" aria-label="Signed-in account">
            <p className="account-display-name">{state.user.displayName}</p>
            <p className="signed-in-email">{state.user.email}</p>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="auth-button auth-button-secondary" type="button" onClick={() => void handleSignOut()} disabled={pending}>
              {pending ? 'Signing out…' : 'Sign out'}
            </button>
          </section>
        </main>
      </div>
    )
  }

  return (
    <main className="auth-page">
      <p className="site-name">Quality Engineering Lab</p>
      <header className="auth-heading">
        <h1>Sign in</h1>
        <p>Use your provisioned account to continue.</p>
      </header>

      {state.status === 'checking' && (
        <p className="auth-message" role="status">Checking your session…</p>
      )}

      {state.status === 'unavailable' && (
        <section className="auth-panel" aria-labelledby="session-unavailable-title">
          <h2 id="session-unavailable-title">Session unavailable</h2>
          <p className="auth-message">We couldn't check your session. Refresh the page to check your account status.</p>
        </section>
      )}

      {state.status === 'signed-out' && (
        <form className="auth-panel auth-form" onSubmit={(event) => void handleSubmit(event)}>
          <label htmlFor="email">Email</label>
          <input
            autoComplete="username"
            id="email"
            name="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
          <label htmlFor="password">Password</label>
          <input
            autoComplete="current-password"
            id="password"
            name="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-button" type="submit" disabled={pending}>
            {pending ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      )}
    </main>
  )
}
