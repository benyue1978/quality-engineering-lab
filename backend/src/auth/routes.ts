import type { FastifyInstance, FastifyReply, FastifyRequest, Session as FastifySession } from 'fastify'
import { dummyPasswordHash, verifyPassword } from './passwords.ts'
import type { AuthUser, AuthUserRepository } from './repository.ts'
import type { SetupRepository } from '../setup/repository.ts'
import type { UserManagementRepository } from '../users/repository.ts'
import type { CompanyRepository } from '../companies/repository.ts'

export interface SessionStore {
  set(sessionStoreId: string, session: FastifySession, callback: (error?: Error) => void): void
  get(sessionStoreId: string, callback: (error: Error | null, session?: FastifySession | null) => void): void
  compareAndSet(sessionStoreId: string, expectedGeneration: string, session: FastifySession, callback: (error?: Error) => void): void
  destroy(sessionStoreId: string, callback: (error?: Error) => void): void
}

export interface AuthOptions {
  sessionSecret: string
  sessionStore: SessionStore
  users: AuthUserRepository
  companies?: CompanyRepository
  setup?: SetupRepository
  userManagement?: UserManagementRepository
}

interface LoginBody {
  email: string
  password: string
}

const authErrorSchema = {
  type: 'object',
  required: ['error'],
  additionalProperties: false,
  properties: { error: { type: 'string' } },
} as const

const loginBodySchema = {
  type: 'object',
  required: ['email', 'password'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', minLength: 1, maxLength: 254 },
    password: { type: 'string', minLength: 1, maxLength: 1024 },
  },
} as const

function publicUser(user: AuthUser) {
  return { id: user.id, email: user.email, displayName: user.displayName, role: user.role }
}

function normalizedEmail(email: string) {
  const value = email.trim().toLowerCase()
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value) ? value : null
}

function rejectCrossSite(request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) {
  const fetchSite = request.headers['sec-fetch-site']
  if (fetchSite !== undefined && fetchSite !== 'same-origin') {
    void reply.code(403).send({ error: 'Forbidden' })
    return
  }
  done()
}

export function registerAuthRoutes(app: FastifyInstance, options: AuthOptions) {
  app.addHook('onRequest', (request, reply, done) => {
    if (request.url.startsWith('/api/auth/') || request.url.startsWith('/api/setup/')) {
      reply.header('Cache-Control', 'no-store')
    }
    done()
  })

  const csrfProtection = (request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) => {
    app.csrfProtection(request, reply, done)
  }

  app.get('/api/auth/csrf', {
    config: { rateLimit: { max: 60, timeWindow: 60_000 } },
    schema: {
      description: 'Issue a no-store CSRF token for the current browser session.',
      response: {
        200: {
          type: 'object',
          required: ['token'],
          additionalProperties: false,
          properties: { token: { type: 'string' } },
        },
        429: authErrorSchema,
      },
    },
  }, async (_request, reply) => ({ token: reply.generateCsrf() }))

  app.post<{ Body: LoginBody }>('/api/auth/login', {
    onRequest: [rejectCrossSite, csrfProtection],
    config: {
      rateLimit: {
        max: 5,
        timeWindow: 60_000,
        errorResponseBuilder: (_request, context) => Object.assign(
          new Error('Too many login attempts. Try again later.'),
          { statusCode: context.statusCode },
        ),
      },
    },
    schema: {
      description: 'Authenticate a pre-provisioned user and rotate the session.',
      body: loginBodySchema,
      response: {
        200: {
          type: 'object',
          required: ['user'],
          additionalProperties: false,
          properties: {
            user: {
              type: 'object',
              required: ['id', 'email', 'displayName', 'role'],
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                email: { type: 'string' },
                displayName: { type: 'string' },
                role: { type: 'string', enum: ['user', 'admin'] },
              },
            },
          },
        },
        401: authErrorSchema,
        403: authErrorSchema,
        429: authErrorSchema,
      },
    },
  }, async (request, reply) => {
    const email = normalizedEmail(request.body.email)
    const user = email ? await options.users.findByEmail(email) : null
    const hash = user?.passwordHash ?? dummyPasswordHash
    const matches = await verifyPassword(hash, request.body.password)

    if (!user || !matches) {
      return reply.code(401).send({ error: 'Invalid email or password' })
    }

    await request.session.regenerate()
    request.session.set('userId', user.id)
    request.session.set('authVersion', user.authVersion)
    return reply.send({ user: publicUser(user) })
  })

  app.post('/api/auth/logout', {
    onRequest: [rejectCrossSite, csrfProtection],
    schema: {
      description: 'Destroy the current server-side session.',
      response: { 204: { description: 'Session destroyed.' }, 403: authErrorSchema },
    },
  }, async (request, reply) => {
    await request.session.destroy()
    return reply.code(204).send()
  })

  app.get('/api/auth/me', {
    schema: {
      description: 'Return the user associated with the current session.',
      response: {
        200: {
          type: 'object',
          required: ['user'],
          additionalProperties: false,
          properties: {
            user: {
              type: 'object',
              required: ['id', 'email', 'displayName', 'role'],
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                email: { type: 'string' },
                displayName: { type: 'string' },
                role: { type: 'string', enum: ['user', 'admin'] },
              },
            },
          },
        },
        401: authErrorSchema,
      },
    },
  }, async (request, reply) => {
    const userId = request.session.get('userId')
    if (!userId) return reply.code(401).send({ error: 'Authentication required' })

    const user = await options.users.findById(userId)
    const authVersion = request.session.get('authVersion') ?? 0
    if (!user || user.authVersion !== authVersion) {
      await request.session.destroy()
      return reply.code(401).send({ error: 'Authentication required' })
    }
    return reply.send({ user: publicUser(user) })
  })
}
