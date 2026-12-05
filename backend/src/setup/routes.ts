import argon2 from 'argon2'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AuthUser } from '../auth/repository.ts'
import type { SetupRepository } from './repository.ts'

interface SetupBody {
  email: string
  displayName: string
  password: string
}

interface SetupRouteOptions {
  repository: SetupRepository
}

const errorSchema = {
  type: 'object',
  required: ['error'],
  additionalProperties: false,
  properties: { error: { type: 'string' } },
} as const

const setupStatusSchema = {
  type: 'object',
  required: ['required'],
  additionalProperties: false,
  properties: { required: { type: 'boolean' } },
} as const

const setupBodySchema = {
  type: 'object',
  required: ['email', 'displayName', 'password'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', minLength: 1, maxLength: 254 },
    displayName: { type: 'string', minLength: 1, maxLength: 100 },
    password: { type: 'string', minLength: 12, maxLength: 1024 },
  },
} as const

const administratorResponseSchema = {
  type: 'object',
  required: ['user'],
  additionalProperties: false,
  properties: {
    user: {
      type: 'object',
      required: ['id', 'email', 'displayName', 'role'],
      additionalProperties: false,
      properties: {
        id: { type: 'string', format: 'uuid' },
        email: { type: 'string', format: 'email' },
        displayName: { type: 'string' },
        role: { type: 'string', enum: ['admin'] },
      },
    },
  },
} as const

function publicUser(user: AuthUser) {
  return { id: user.id, email: user.email, displayName: user.displayName, role: user.role }
}

function normalizedEmail(email: string) {
  const value = email.trim().toLowerCase()
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value) ? value : null
}

function normalizedDisplayName(displayName: string) {
  const value = displayName.trim()
  return value.length >= 1 && value.length <= 100 ? value : null
}

function rejectCrossSite(request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) {
  const fetchSite = request.headers['sec-fetch-site']
  if (fetchSite !== undefined && fetchSite !== 'same-origin') {
    void reply.code(403).send({ error: 'Forbidden' })
    return
  }
  done()
}

function requireCsrf(app: FastifyInstance) {
  return (request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) => {
    app.csrfProtection(request, reply, done)
  }
}

function rejectNonStringFields(request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) {
  const body: unknown = request.body
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    done()
    return
  }
  const input = body as Record<string, unknown>
  const fields = ['email', 'displayName', 'password']
  if (fields.some((field) => field in input && typeof input[field] !== 'string')) {
    void reply.code(400).send({ error: 'Invalid administrator details' })
    return
  }
  done()
}

export function registerSetupRoutes(app: FastifyInstance, options: SetupRouteOptions) {
  app.get('/api/setup/status', {
    config: { rateLimit: { max: 60, timeWindow: 60_000 } },
    schema: {
      description: 'Report whether the first administrator still needs to be created.',
      response: { 200: setupStatusSchema, 429: errorSchema },
    },
  }, async () => ({ required: !(await options.repository.hasAdministrator()) }))

  app.post<{ Body: SetupBody }>('/api/setup/admin', {
    onRequest: [rejectCrossSite, requireCsrf(app)],
    preValidation: [rejectNonStringFields],
    config: {
      rateLimit: {
        max: 5,
        timeWindow: 60_000,
        errorResponseBuilder: (_request, context) => Object.assign(
          new Error('Too many setup attempts. Try again later.'),
          { statusCode: context.statusCode },
        ),
      },
    },
    schema: {
      description: 'Create and sign in as the first administrator. Setup is permanently closed after an administrator exists.',
      body: setupBodySchema,
      response: {
        201: administratorResponseSchema,
        400: errorSchema,
        403: errorSchema,
        409: errorSchema,
        429: errorSchema,
      },
    },
  }, async (request, reply) => {
    const email = normalizedEmail(request.body.email)
    const displayName = normalizedDisplayName(request.body.displayName)
    if (!email || !displayName) return reply.code(400).send({ error: 'Invalid administrator details' })

    const passwordHash = await argon2.hash(request.body.password, { type: argon2.argon2id })
    const user = await options.repository.createFirstAdministrator({ email, displayName, passwordHash })
    if (!user) {
      if (await options.repository.hasAdministrator()) {
        return reply.code(409).send({ error: 'Initial administrator setup is complete.' })
      }
      return reply.code(400).send({ error: 'Invalid administrator details' })
    }

    await request.session.regenerate()
    request.session.set('userId', user.id)
    request.session.set('authVersion', user.authVersion)
    return reply.code(201).send({ user: publicUser(user) })
  })
}
