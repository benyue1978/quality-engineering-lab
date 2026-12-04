import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'

import { HealthPage } from './HealthPage'
import './styles.css'

const root = document.getElementById('root')

if (!root) {
  throw new Error('The application root is missing')
}

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/health" replace />} />
        <Route path="/health" element={<HealthPage />} />
        <Route path="*" element={<Navigate to="/health" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
