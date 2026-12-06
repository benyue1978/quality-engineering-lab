import { useEffect, useState } from 'react'

const statusContent = {
  checking: {
    label: 'Checking',
    description: 'Waiting for the API and database to respond.',
  },
  healthy: {
    label: 'Healthy',
    description: 'The API can reach the database.',
  },
  unavailable: {
    label: 'Unavailable',
    description: 'The API or database did not respond as expected.',
  },
} as const

type HealthStatus = keyof typeof statusContent

function isHealthyBody(body: unknown): boolean {
  return typeof body === 'object'
    && body !== null
    && 'status' in body
    && body.status === 'healthy'
}

export function HealthPage() {
  const [health, setHealth] = useState<HealthStatus>('checking')

  useEffect(() => {
    const controller = new AbortController()
    document.title = 'System health | Quality Engineering Lab'

    async function checkHealth() {
      let nextStatus: HealthStatus = 'unavailable'

      try {
        const response = await fetch('/api/health', { signal: controller.signal })

        if (response.status === 200 && isHealthyBody(await response.json())) {
          nextStatus = 'healthy'
        }
      } catch {
        // A failed request or invalid response leaves the service unavailable.
      }

      if (!controller.signal.aborted) {
        setHealth(nextStatus)
      }
    }

    void checkHealth()
    return () => controller.abort()
  }, [])

  return (
    <main className="health-page">
      <p className="site-name">Quality Engineering Lab</p>
      <h1>System health</h1>
      <div className="health-status" data-state={health} role="status">
        <span className="status-light" aria-hidden="true" />
        <div>
          <p className="status-label">{statusContent[health].label}</p>
          <p className="status-description">{statusContent[health].description}</p>
        </div>
      </div>
    </main>
  )
}
