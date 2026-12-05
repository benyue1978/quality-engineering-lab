import { useEffect, useState } from 'react'

import { createFirstAdministrator, fetchSetupRequired, SetupApiError } from './setup/setup-api'

interface SetupPageProps {
  onCreated(): void
  onAlreadyCompleted(): void
}

export function SetupPage({ onCreated, onAlreadyCompleted }: SetupPageProps) {
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [completion, setCompletion] = useState<'created' | 'already-completed' | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (completion === 'created') onCreated()
    else if (completion === 'already-completed') onAlreadyCompleted()
  }, [completion, onAlreadyCompleted, onCreated])

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError(null)

    try {
      await createFirstAdministrator({ email, displayName, password })
      setPassword('')
      setCompletion('created')
    } catch (cause) {
      setPassword('')
      if (cause instanceof SetupApiError && cause.kind === 'conflict') {
        try {
          const required = await fetchSetupRequired()
          if (!required) {
            setCompletion('already-completed')
            return
          }
        } catch {
          // Keep the page available with a generic message if setup status cannot be refreshed.
        }
      }
      setError('Setup could not be completed. Check your details and try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="auth-page">
      <p className="site-name">Quality Engineering Lab</p>
      <div className="auth-heading">
        <p className="auth-eyebrow">First-run setup</p>
        <h1>Create the first administrator</h1>
      </div>

      <form className="auth-panel auth-form" onSubmit={(event) => void handleSubmit(event)}>
        <p className="auth-intro">Create the administrator account that will manage this workspace.</p>
        <label htmlFor="setup-email">Email</label>
        <input
          autoComplete="username"
          id="setup-email"
          name="email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          maxLength={254}
          required
        />
        <label htmlFor="setup-display-name">Display name</label>
        <input
          autoComplete="name"
          id="setup-display-name"
          name="displayName"
          type="text"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          minLength={1}
          maxLength={100}
          required
        />
        <label htmlFor="setup-password">Password</label>
        <input
          autoComplete="new-password"
          id="setup-password"
          name="password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          minLength={12}
          maxLength={1024}
          required
        />
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="auth-button" type="submit" disabled={pending}>
          {pending ? 'Creating administrator…' : 'Create administrator'}
        </button>
      </form>
    </main>
  )
}
