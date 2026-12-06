import { Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.ts'

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
})

describe('GET /api/health', () => {
  it('returns a non-cacheable success when the database marker exists', async () => {
    app = await buildApp({ hasHealthMarker: async () => true })

    const response = await app.inject('/api/health')

    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ status: 'healthy' })
  })

  it('returns a non-cacheable unavailable response when the database marker is missing', async () => {
    app = await buildApp({ hasHealthMarker: async () => false })

    const response = await app.inject('/api/health')

    expect(response.statusCode).toBe(503)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ status: 'unavailable' })
  })

  it('keeps database errors out of the public response', async () => {
    app = await buildApp({
      hasHealthMarker: async () => {
        throw new Error('Internal database error')
      },
    })

    const response = await app.inject('/api/health')

    expect(response.statusCode).toBe(503)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ status: 'unavailable' })
  })
})

it('omits query parameters from request logs', async () => {
  let logs = ''
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logs += chunk.toString()
      callback()
    },
  })
  app = await buildApp({ hasHealthMarker: async () => true, logger: { stream } })

  const response = await app.inject('/api/health?cursor=private-boundary')

  expect(response.statusCode).toBe(200)
  expect(logs).toContain('/api/health')
  expect(logs).not.toContain('private-boundary')
})

it('keeps unmatched-route details and query parameters out of responses and logs', async () => {
  let logs = ''
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logs += chunk.toString()
      callback()
    },
  })
  app = await buildApp({ hasHealthMarker: async () => true, logger: { stream } })
  const privateCursor = 'Northstar-Fieldworks-21a36c48-1495-47f7-b7ab-65752d665ca9'

  const response = await app.inject(`/api/missing?cursor=${privateCursor}`)

  expect(response.statusCode).toBe(404)
  expect(response.body).toBe(JSON.stringify({ error: 'Not Found' }))
  expect(logs).not.toContain(privateCursor)
})

it('publishes both response schemas in OpenAPI', async () => {
  app = await buildApp({ hasHealthMarker: async () => true })

  const response = await app.inject('/api/openapi.json')

  expect(response.statusCode).toBe(200)
  expect(response.json()).toMatchObject({
    openapi: '3.0.3',
    paths: {
      '/api/health': {
        get: {
          responses: {
            200: { content: { 'application/json': { schema: { properties: { status: { enum: ['healthy'] } } } } } },
            503: { content: { 'application/json': { schema: { properties: { status: { enum: ['unavailable'] } } } } } },
          },
        },
      },
    },
  })
})
