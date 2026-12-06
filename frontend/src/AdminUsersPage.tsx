import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { WorkspaceHeader } from './WorkspaceHeader'
import { useAuth } from './auth/AuthProvider'
import {
  createManagedUser,
  deactivateManagedUser,
  listManagedUsers,
  reactivateManagedUser,
  updateManagedUser,
} from './users/users-api'
import type { ManagedUser, UserRole } from './users/users-api'

type FormMode = { kind: 'create' } | { kind: 'edit'; user: ManagedUser } | null

function dateLabel(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function AccessDenied() {
  return (
    <main className="auth-page">
      <p className="site-name">Quality Engineering Lab</p>
      <div className="auth-heading">
        <p className="auth-eyebrow">Account administration</p>
        <h1>Access denied</h1>
      </div>
      <p className="auth-message">An active administrator account is required to manage users.</p>
      <Link to="/" className="management-link">Return to your account</Link>
    </main>
  )
}

export function AdminUsersPage() {
  const { state } = useAuth()
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [usersLoadError, setUsersLoadError] = useState<string | null>(null)
  const [mode, setMode] = useState<FormMode>(null)
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<UserRole>('user')
  const [revision, setRevision] = useState(0)
  const isAdministrator = state.status === 'signed-in' && state.user.role === 'admin'

  useEffect(() => {
    if (!isAdministrator) return
    let active = true
    setLoading(true)
    setUsersLoadError(null)
    void listManagedUsers()
      .then((result) => { if (active) setUsers(result) })
      .catch(() => { if (active) setUsersLoadError('Users could not be loaded. Refresh the page to reload the user list.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [isAdministrator, revision])

  function resetForm() {
    setMode(null)
    setDisplayName('')
    setEmail('')
    setPassword('')
    setRole('user')
  }

  function beginCreate() {
    resetForm()
    setMode({ kind: 'create' })
  }

  function beginEdit(user: ManagedUser) {
    setDisplayName(user.displayName)
    setEmail(user.email)
    setPassword('')
    setRole(user.role)
    setMode({ kind: 'edit', user })
    setError(null)
  }

  async function submitForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!mode) return
    setPending(true)
    setError(null)
    try {
      if (mode.kind === 'create') {
        await createManagedUser({ email, displayName, password, role })
      } else {
        await updateManagedUser(mode.user.id, { email, displayName, role })
      }
      resetForm()
      setRevision((value) => value + 1)
    } catch {
      setError('User changes could not be saved. Check the details and use the form action to submit the changes.')
    } finally {
      setPending(false)
    }
  }

  async function changeStatus(user: ManagedUser) {
    setPending(true)
    setError(null)
    try {
      if (user.status === 'active') await deactivateManagedUser(user.id)
      else await reactivateManagedUser(user.id)
      setRevision((value) => value + 1)
    } catch {
      setError('User status could not be changed. Refresh the user list to confirm the current status.')
    } finally {
      setPending(false)
    }
  }

  if (state.status === 'checking') {
    return <main className="admin-page"><p className="auth-message" role="status">Checking your session…</p></main>
  }
  if (state.status === 'unavailable') {
    return <main className="admin-page"><p className="auth-error" role="alert">Your session could not be checked.</p></main>
  }
  if (state.status !== 'signed-in' || !isAdministrator) return <AccessDenied />

  return (
    <div className="admin-workspace-page">
      <WorkspaceHeader activePage="users" />
      <main className="admin-page" id="admin-users-main" tabIndex={-1}>
        <header className="admin-header">
          <div>
            <p className="auth-eyebrow">Administrator workspace</p>
            <h1>Manage users</h1>
            <p className="admin-description">Create accounts and manage access.</p>
          </div>
        </header>

        <div className="admin-toolbar">
          {!loading && !usersLoadError && <p>{users.length} {users.length === 1 ? 'account' : 'accounts'}</p>}
          <button className="auth-button" type="button" onClick={beginCreate}>Create user</button>
        </div>

        {error && <p className="auth-error admin-error" role="alert">{error}</p>}

        {mode && (
          <section className="user-form-panel" aria-labelledby="user-form-title">
            <div className="user-form-heading">
              <p className="auth-eyebrow">Account details</p>
              <h2 id="user-form-title">{mode.kind === 'create' ? 'Create user' : 'Edit user'}</h2>
            </div>
            <form className="auth-form user-form" onSubmit={(event) => void submitForm(event)}>
              <label htmlFor="displayName">Display name</label>
              <input id="displayName" name="displayName" maxLength={100} value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
              <label htmlFor="managedEmail">Email</label>
              <input id="managedEmail" name="email" type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
              {mode.kind === 'create' && (
                <>
                  <label htmlFor="initialPassword">Initial password</label>
                  <input id="initialPassword" name="password" type="password" minLength={12} maxLength={1024} value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="new-password" />
                </>
              )}
              <label htmlFor="userRole">Role</label>
              <select id="userRole" name="role" value={role} onChange={(event) => setRole(event.target.value as UserRole)}>
                <option value="user">user</option>
                <option value="admin">admin</option>
              </select>
              <div className="user-form-actions">
                <button className="auth-button" type="submit" disabled={pending}>
                  {pending ? 'Saving…' : mode.kind === 'create' ? 'Create account' : 'Save changes'}
                </button>
                <button className="auth-button auth-button-secondary" type="button" onClick={resetForm} disabled={pending}>Cancel</button>
              </div>
            </form>
          </section>
        )}

        <div className="user-table-wrap" aria-live="polite">
          {loading ? <p className="auth-message" role="status">Loading users…</p> : usersLoadError ? (
            <p className="auth-error admin-error" role="alert">{usersLoadError}</p>
          ) : (
            <table className="user-table">
              <thead>
                <tr>
                  <th scope="col">User</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Created</th>
                  <th scope="col">Updated</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td data-label="User">
                      <div className="user-identity">
                        <span className="user-name">{user.displayName}</span>
                        <span className="user-email">{user.email}</span>
                      </div>
                    </td>
                    <td data-label="Role"><span className={`role-label role-${user.role}`}>{user.role}</span></td>
                    <td data-label="Status"><span className={`status-label status-${user.status}`}>{user.status}</span></td>
                    <td data-label="Created"><time dateTime={user.createdAt}>{dateLabel(user.createdAt)}</time></td>
                    <td data-label="Updated"><time dateTime={user.updatedAt}>{dateLabel(user.updatedAt)}</time></td>
                    <td className="user-actions" data-label="Actions">
                      <div className="user-action-buttons">
                        <button className="text-button" type="button" onClick={() => beginEdit(user)}>Edit</button>
                        <button className="text-button" type="button" onClick={() => void changeStatus(user)} disabled={pending}>
                          {user.status === 'active' ? 'Deactivate' : 'Reactivate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!users.length && <tr><td className="empty-users" colSpan={6}>No accounts yet. Create the first user to get started.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      </main>
    </div>
  )
}
