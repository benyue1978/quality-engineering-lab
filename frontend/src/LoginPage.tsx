import { useState } from 'react'
import { Link } from 'react-router'

import { AuthApiError } from './auth/auth-api'
import { useAuth } from './auth/AuthProvider'

export function LoginPage() {
  const { state, signIn, signOut, checkSession } = useAuth()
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
        : 'Sign in is unavailable. Please try again.')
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
      setError('Sign out is unavailable. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="auth-page">
      <p className="site-name">Quality Engineering Lab</p>
      <div className="auth-heading">
        <p className="auth-eyebrow">CRM workspace</p>
        <h1>{state.status === 'signed-in' ? 'You are signed in' : 'Sign in'}</h1>
      </div>

      {state.status === 'checking' && (
        <p className="auth-message" role="status">Checking your session…</p>
      )}

      {state.status === 'unavailable' && (
        <section className="auth-panel" aria-labelledby="session-unavailable-title">
          <h2 id="session-unavailable-title">Session unavailable</h2>
          <p className="auth-message">We could not check your session. Try again in a moment.</p>
          <button className="auth-button" type="button" onClick={() => void checkSession()}>
            Try again
          </button>
        </section>
      )}

      {state.status === 'signed-out' && (
        <form className="auth-panel auth-form" onSubmit={(event) => void handleSubmit(event)}>
          <p className="auth-intro">Use your provisioned account to continue.</p>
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

      {state.status === 'signed-in' && (
        <section className="auth-panel signed-in-panel" aria-label="Signed-in account">
          <p className="auth-intro">Signed in as</p>
          <p className="signed-in-email">{state.user.email}</p>
          <Link className="management-link" to="/companies">Open companies</Link>
          {state.user.role === 'admin' && <Link className="management-link" to="/admin/users">Manage users</Link>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-button auth-button-secondary" type="button" onClick={() => void handleSignOut()} disabled={pending}>
            {pending ? 'Signing out…' : 'Sign out'}
          </button>
        </section>
      )}
    </main>
  )
}
