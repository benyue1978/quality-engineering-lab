import { useCallback, useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'

import { fetchSetupRequired } from './setup-api'
import { SetupPage } from '../SetupPage'

type GateState = 'checking' | 'required' | 'complete' | 'unavailable'

export function SetupGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<GateState>('checking')
  const [retry, setRetry] = useState(0)
  const [completionPath, setCompletionPath] = useState<'/admin/users' | '/login' | null>(null)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    void fetchSetupRequired(controller.signal)
      .then((required) => {
        if (active) setState(required ? 'required' : 'complete')
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setState('unavailable')
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [retry])

  useEffect(() => {
    if (location.pathname !== '/setup') setCompletionPath(null)
  }, [location.pathname])

  const finishSetup = useCallback((path: '/admin/users' | '/login') => {
    setCompletionPath(path)
    setState('complete')
    navigate(path, { replace: true })
  }, [navigate])
  const finishCreatedSetup = useCallback(() => finishSetup('/admin/users'), [finishSetup])
  const finishConflictedSetup = useCallback(() => finishSetup('/login'), [finishSetup])

  if (state === 'checking') {
    return <main className="auth-page"><p className="auth-message" role="status">Checking system setup…</p></main>
  }

  if (state === 'unavailable') {
    return (
      <main className="auth-page">
        <p className="site-name">Quality Engineering Lab</p>
        <section className="auth-panel" aria-labelledby="setup-unavailable-title">
          <h1 id="setup-unavailable-title">Setup unavailable</h1>
          <p className="auth-message">We could not check the system setup. Try again in a moment.</p>
          <button className="auth-button" type="button" onClick={() => setRetry((value) => value + 1)}>
            Try again
          </button>
        </section>
      </main>
    )
  }

  if (state === 'required') {
    return (
      <SetupPage
        onCreated={finishCreatedSetup}
        onAlreadyCompleted={finishConflictedSetup}
      />
    )
  }

  if (location.pathname === '/setup') {
    if (completionPath) {
      return <main className="auth-page"><p className="auth-message" role="status">Opening your workspace…</p></main>
    }
    return <Navigate to="/login" replace />
  }
  return children
}
