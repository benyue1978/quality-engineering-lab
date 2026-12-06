import { Link } from 'react-router'

import { useAuth } from './auth/AuthProvider'

export type WorkspacePage = 'companies' | 'company-detail' | 'account' | 'users'

export function WorkspaceHeader({ activePage }: { activePage: WorkspacePage }) {
  const { state } = useAuth()
  const canManageUsers = state.status === 'signed-in' && state.user.role === 'admin'
  const mainTargetId = {
    companies: 'companies-main',
    'company-detail': 'company-detail-main',
    account: 'account-main',
    users: 'admin-users-main',
  }[activePage]

  return (
    <header className="workspace-appbar">
      <a className="workspace-skip-link" href={`#${mainTargetId}`}>Skip to main content</a>
      <p className="workspace-brand">Quality Engineering Lab</p>
      <nav aria-label="Workspace navigation" className="workspace-navigation">
        <Link to="/companies" aria-current={activePage === 'companies' ? 'page' : activePage === 'company-detail' ? 'location' : undefined}>
          Companies
        </Link>
        <Link to="/" aria-current={activePage === 'account' ? 'page' : undefined}>Account</Link>
        {canManageUsers && (
          <Link to="/admin/users" aria-current={activePage === 'users' ? 'page' : undefined}>Manage users</Link>
        )}
      </nav>
    </header>
  )
}
