import cookie from '@fastify/cookie'
import csrfProtection from '@fastify/csrf-protection'
import rateLimit from '@fastify/rate-limit'
import session from '@fastify/session'
import swagger from '@fastify/swagger'
import Fastify from 'fastify'
import type { FastifyServerOptions } from 'fastify'
import { registerAuthRoutes } from './auth/routes.ts'
import type { AuthOptions } from './auth/routes.ts'
import { registerSetupRoutes } from './setup/routes.ts'
import { registerUserRoutes } from './users/routes.ts'
import { registerCompanyRoutes } from './companies/routes.ts'

export interface AppOptions {
  hasHealthMarker: () => Promise<boolean>
  auth?: AuthOptions
  trustProxy?: boolean
  logger?: FastifyServerOptions['logger']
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

export function buildApp({ hasHealthMarker, auth, trustProxy = false, logger = false }: AppOptions) {
  const loggerOptions = typeof logger === 'object' && logger !== null ? logger : {}
  const app = Fastify({
    logger: logger ? {
      ...loggerOptions,
      serializers: {
        ...loggerOptions.serializers,
        req: (request) => ({
          method: request.method,
          url: request.url.split('?', 1)[0],
          host: request.host,
          remoteAddress: request.ip,
          remotePort: request.socket?.remotePort,
        }),
      },
    } : false,
    trustProxy,
  })
  app.setErrorHandler((error, request, reply) => {
    const statusCode = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode
      : 500
    if (statusCode >= 500) {
      request.log.error({ errorType: error instanceof Error ? error.name : 'UnknownError' }, 'Request handling failed')
      return reply.code(500).send({ error: 'Internal Server Error' })
    }
    if (statusCode === 429) {
      const message = request.url.startsWith('/api/auth/csrf')
        ? 'Too many authentication requests. Try again later.'
        : request.url.startsWith('/api/setup/')
          ? 'Too many setup attempts. Try again later.'
          : request.url.startsWith('/api/admin/users')
            ? 'Too many user-management requests. Try again later.'
            : 'Too many login attempts. Try again later.'
      return reply.code(429).send({ error: message })
    }
    const message = statusCode === 400 ? 'Bad Request' : statusCode === 404 ? 'Not Found' : 'Request rejected'
    return reply.code(statusCode).send({ error: message })
  })
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Not Found' }))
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

  if (auth) {
    if (auth.sessionSecret.length < 32) {
      throw new Error('SESSION_SECRET must contain at least 32 characters')
    }
    app.register(async function authPlugins(authApp) {
      authApp.register(cookie)
      authApp.register(session, {
        secret: auth.sessionSecret,
        store: auth.sessionStore,
        saveUninitialized: false,
        rolling: true,
        cookie: {
          httpOnly: true,
          sameSite: 'lax',
          secure: 'auto',
          path: '/',
          maxAge: 12 * 60 * 60 * 1000,
        },
      })
      authApp.register(csrfProtection, { sessionPlugin: '@fastify/session' })
      authApp.register(rateLimit, { global: false })
      authApp.after((error) => {
        if (error) throw error
        registerAuthRoutes(authApp, auth)
        if (auth.setup) registerSetupRoutes(authApp, { repository: auth.setup })
        if (auth.userManagement) {
          registerUserRoutes(authApp, { authUsers: auth.users, users: auth.userManagement })
        }
        if (auth.companies) {
          registerCompanyRoutes(authApp, {
            users: auth.users,
            companies: auth.companies,
            sessionSecret: auth.sessionSecret,
          })
        }
      })
    })
  }

  return app
}
