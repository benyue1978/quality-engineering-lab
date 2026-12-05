import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'

import { HealthPage } from './HealthPage'
import { LoginPage } from './LoginPage'
import { AuthProvider } from './auth/AuthProvider'
import './styles.css'

function AuthenticatedEntry() {
  return (
    <AuthProvider>
      <LoginPage />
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
        <Route path="/" element={<AuthenticatedEntry />} />
        <Route path="/login" element={<AuthenticatedEntry />} />
        <Route path="/health" element={<HealthPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
