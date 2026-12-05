import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'

import { HealthPage } from './HealthPage'
import { AdminUsersPage } from './AdminUsersPage'
import { LoginPage } from './LoginPage'
import { SetupGate } from './setup/SetupGate'
import { AuthProvider } from './auth/AuthProvider'
import './styles.css'

function AuthenticatedApplication() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin/users" element={<AdminUsersPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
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
