import swagger from '@fastify/swagger'
import Fastify from 'fastify'

export interface AppOptions {
  hasHealthMarker: () => Promise<boolean>
  logger?: boolean
}

const healthy = { status: 'healthy' } as const
const unavailable = { status: 'unavailable' } as const

function healthSchema(status: 'healthy' | 'unavailable', description: string) {
  return {
    description,
    type: 'object',
    required: ['status'],
    additionalProperties: false,
    properties: { status: { type: 'string', enum: [status] } },
  }
}

export function buildApp({ hasHealthMarker, logger = false }: AppOptions) {
  const app = Fastify({ logger })
  app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: { title: 'Quality Engineering Lab API', version: '1.0.0' },
    },
  })

  app.register(async function healthRoutes(service) {
    service.get('/api/health', {
      schema: {
        description: 'Check whether the initialized database is ready.',
        response: {
          200: healthSchema('healthy', 'Database marker is readable.'),
          503: healthSchema('unavailable', 'Database marker could not be read.'),
        },
      },
    }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store')

      try {
        if (await hasHealthMarker()) {
          return reply.code(200).send(healthy)
        }

        request.log.warn('Database health marker is missing')
      } catch (error) {
        request.log.warn({
          errorType: error instanceof Error ? error.name : typeof error,
        }, 'Database health query failed')
      }

      return reply.code(503).send(unavailable)
    })

    service.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger())
  })

  return app
}
