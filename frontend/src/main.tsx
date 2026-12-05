import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'

import { HealthPage } from './HealthPage'
import { AdminUsersPage } from './AdminUsersPage'
import { LoginPage } from './LoginPage'
import { CompaniesPage } from './companies/CompaniesPage'
import { CompanyDetailPage } from './companies/CompanyDetailPage'
import { SetupGate } from './setup/SetupGate'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import './styles.css'

function AuthenticatedApplication() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin/users" element={<AdminUsersPage />} />
        <Route path="/companies" element={<AuthenticatedRoute><CompaniesPage /></AuthenticatedRoute>} />
        <Route path="/companies/:companyId" element={<AuthenticatedRoute><CompanyDetailPage /></AuthenticatedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
}

function AuthenticatedRoute({ children }: { children: React.ReactNode }) {
  const { state } = useAuth()
  if (state.status === 'checking') {
    return <main className="auth-page"><p className="auth-message" role="status">Checking your session…</p></main>
  }
  if (state.status === 'unavailable') {
    return <main className="auth-page"><p className="auth-error" role="alert">Your session could not be checked.</p></main>
  }
  if (state.status === 'signed-out') return <Navigate to="/login" replace />
  return children
}

const root = document.getElementById('root')

if (!root) {
  throw new Error('The application root is missing')
}

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/health" element={<HealthPage />} />
        <Route path="/*" element={<SetupGate><AuthenticatedApplication /></SetupGate>} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
