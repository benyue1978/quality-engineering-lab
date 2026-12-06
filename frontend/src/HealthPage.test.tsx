import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { HealthPage } from './HealthPage'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('announces that health is being checked while the request is pending', () => {
  const fetchHealth = vi.fn(() => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', fetchHealth)

  render(<HealthPage />)

  expect(screen.getByRole('heading', { name: 'System health' })).toBeDefined()
  expect(document.title).toBe('System health | Quality Engineering Lab')
  expect(screen.getByRole('status').textContent).toContain('Checking')
  expect(screen.getByRole('status').getAttribute('data-state')).toBe('checking')
  expect(fetchHealth).toHaveBeenCalledWith('/api/health', {
    signal: expect.any(AbortSignal),
  })
  expect(fetchHealth).toHaveBeenCalledTimes(1)
})

test('displays a healthy result returned by the API', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 'healthy' })))

  render(<HealthPage />)

  expect(await screen.findByText('Healthy')).toBeDefined()
  expect(screen.getByRole('status').getAttribute('data-state')).toBe('healthy')
})

test('displays an unavailable result when the API returns HTTP 503', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
    Response.json({ status: 'unavailable' }, { status: 503 }),
  ))

  render(<HealthPage />)

  expect(await screen.findByText('Unavailable')).toBeDefined()
  expect(screen.getByRole('status').getAttribute('data-state')).toBe('unavailable')
})

test('displays an unavailable result when the API cannot be reached', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

  render(<HealthPage />)

  expect(await screen.findByText('Unavailable')).toBeDefined()
})
