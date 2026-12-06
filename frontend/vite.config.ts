import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [tailwindcss(), react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': process.env.API_URL || 'http://127.0.0.1:3000',
    },
  },
  test: {
    environment: 'jsdom',
    coverage: {
      include: ['src/HealthPage.tsx'],
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: '../artifacts/unit/frontend/coverage',
    },
  },
})
