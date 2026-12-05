import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'

import { fetchCurrentUser, signIn, signOut } from './auth-api'
import type { AuthUser } from './auth-api'

type AuthState =
  | { status: 'checking' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: AuthUser }
  | { status: 'unavailable' }

interface AuthContextValue {
  state: AuthState
  signIn(email: string, password: string): Promise<void>
  signOut(): Promise<void>
  checkSession(): Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'checking' })

  const checkSession = useCallback(async () => {
    setState({ status: 'checking' })
    try {
      const user = await fetchCurrentUser()
      setState(user ? { status: 'signed-in', user } : { status: 'signed-out' })
    } catch {
      setState({ status: 'unavailable' })
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    void fetchCurrentUser(controller.signal)
      .then((user) => {
        if (active) setState(user ? { status: 'signed-in', user } : { status: 'signed-out' })
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setState({ status: 'unavailable' })
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [])

  const authenticate = useCallback(async (email: string, password: string) => {
    const user = await signIn(email, password)
    setState({ status: 'signed-in', user })
  }, [])

  const endSession = useCallback(async () => {
    await signOut()
    setState({ status: 'signed-out' })
  }, [])

  const value = useMemo(() => ({
    state,
    signIn: authenticate,
    signOut: endSession,
    checkSession,
  }), [state, authenticate, endSession, checkSession])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used within an AuthProvider')
  return value
}
