import argon2 from 'argon2'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AuthUserRepository } from '../auth/repository.ts'
import type { UserManagementRepository } from './repository.ts'
import { UserConflictError } from './repository.ts'

interface UserCreateBody {
  email: string
  displayName: string
  password: string
  role?: 'user' | 'admin'
}

interface UserUpdateBody {
  email?: string
  displayName?: string
  role?: 'user' | 'admin'
}

interface UserRouteOptions {
  authUsers: AuthUserRepository
  users: UserManagementRepository
}

const errorSchema = {
  type: 'object',
  required: ['error'],
  additionalProperties: false,
  properties: { error: { type: 'string' } },
} as const

const roleSchema = { type: 'string', enum: ['user', 'admin'] } as const
const userReadRateLimit = { max: 60, timeWindow: 60_000 }

const userSchema = {
  type: 'object',
  required: ['id', 'email', 'displayName', 'role', 'status', 'createdAt', 'updatedAt', 'deactivatedAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    email: { type: 'string', format: 'email' },
    displayName: { type: 'string' },
    role: roleSchema,
    status: { type: 'string', enum: ['active', 'deactivated'] },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    deactivatedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
  },
} as const

const userResponseSchema = {
  type: 'object',
  required: ['user'],
  additionalProperties: false,
  properties: { user: userSchema },
} as const

const listResponseSchema = {
  type: 'object',
  required: ['users'],
  additionalProperties: false,
  properties: { users: { type: 'array', items: userSchema } },
} as const

const createBodySchema = {
  type: 'object',
  required: ['email', 'displayName', 'password'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', minLength: 1, maxLength: 254 },
    displayName: { type: 'string', minLength: 1, maxLength: 100 },
    password: { type: 'string', minLength: 12, maxLength: 1024 },
    role: roleSchema,
  },
} as const

const updateBodySchema = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: {
    email: { type: 'string', minLength: 1, maxLength: 254 },
    displayName: { type: 'string', minLength: 1, maxLength: 100 },
    role: roleSchema,
  },
} as const

function publicUser(user: Awaited<ReturnType<UserManagementRepository['findById']>>) {
  if (!user) return null
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    deactivatedAt: user.deactivatedAt,
  }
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

function conflict(error: unknown) {
  return error instanceof UserConflictError
}

function requireAdmin(options: UserRouteOptions) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = request.session.get('userId')
    if (!userId) return reply.code(401).send({ error: 'Authentication required' })

    const user = await options.authUsers.findById(userId)
    if (!user) {
      await request.session.destroy()
      return reply.code(401).send({ error: 'Authentication required' })
    }
    const authVersion = request.session.get('authVersion') ?? 0
    if (user.authVersion !== authVersion) {
      await request.session.destroy()
      return reply.code(401).send({ error: 'Authentication required' })
    }
    if (user.role !== 'admin') return reply.code(403).send({ error: 'Administrator access required' })
  }
}

export function registerUserRoutes(app: FastifyInstance, options: UserRouteOptions) {
  const administrator = requireAdmin(options)
  const stateChangingHooks = [
    rejectCrossSite,
    (request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) => {
      app.csrfProtection(request, reply, done)
    },
  ]

  app.addHook('onRequest', (request, reply, done) => {
    if (request.url.startsWith('/api/admin/users')) reply.header('Cache-Control', 'no-store')
    done()
  })

  app.get('/api/admin/users', {
    config: { rateLimit: userReadRateLimit },
    preHandler: administrator,
    schema: {
      description: 'List application users. Administrator access is required.',
      response: { 200: listResponseSchema, 401: errorSchema, 403: errorSchema, 429: errorSchema },
    },
  }, async () => {
    const users = await options.users.list()
    return { users: users.map((user) => publicUser(user)) }
  })

  app.get<{ Params: { id: string } }>('/api/admin/users/:id', {
    config: { rateLimit: userReadRateLimit },
    preHandler: administrator,
    schema: {
      description: 'Read one application user. Administrator access is required.',
      params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', format: 'uuid' } } },
      response: { 200: userResponseSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 429: errorSchema },
    },
  }, async (request, reply) => {
    const user = await options.users.findById(request.params.id)
    if (!user) return reply.code(404).send({ error: 'Not Found' })
    return { user: publicUser(user) }
  })

  app.post<{ Body: UserCreateBody }>('/api/admin/users', {
    onRequest: stateChangingHooks,
    preHandler: administrator,
    schema: {
      description: 'Create a user with an initial password. Administrator access and CSRF protection are required.',
      body: createBodySchema,
      response: { 201: userResponseSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 409: errorSchema },
    },
  }, async (request, reply) => {
    const email = normalizedEmail(request.body.email)
    const displayName = normalizedDisplayName(request.body.displayName)
    if (!email || !displayName) return reply.code(400).send({ error: 'Invalid user details' })

    const passwordHash = await argon2.hash(request.body.password, { type: argon2.argon2id })
    try {
      const user = await options.users.create({
        email,
        displayName,
        passwordHash,
        role: request.body.role ?? 'user',
      })
      return reply.code(201).send({ user: publicUser(user) })
    } catch (error) {
      if (conflict(error)) return reply.code(409).send({ error: 'User already exists or transition is not allowed' })
      throw error
    }
  })

  app.patch<{ Params: { id: string }; Body: UserUpdateBody }>('/api/admin/users/:id', {
    onRequest: stateChangingHooks,
    preHandler: administrator,
    schema: {
      description: 'Update a user email, display name, or role. Administrator access and CSRF protection are required.',
      params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', format: 'uuid' } } },
      body: updateBodySchema,
      response: { 200: userResponseSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
    },
  }, async (request, reply) => {
    const input: { email?: string; displayName?: string; role?: 'user' | 'admin' } = {}
    if (request.body.email !== undefined) {
      const email = normalizedEmail(request.body.email)
      if (!email) return reply.code(400).send({ error: 'Invalid email' })
      input.email = email
    }
    if (request.body.displayName !== undefined) {
      const displayName = normalizedDisplayName(request.body.displayName)
      if (!displayName) return reply.code(400).send({ error: 'Invalid display name' })
      input.displayName = displayName
    }
    if (request.body.role !== undefined) input.role = request.body.role

    try {
      const user = await options.users.update(request.params.id, input)
      if (!user) return reply.code(404).send({ error: 'Not Found' })
      return { user: publicUser(user) }
    } catch (error) {
      if (conflict(error)) return reply.code(409).send({ error: 'User already exists or transition is not allowed' })
      throw error
    }
  })

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/deactivate', {
    onRequest: stateChangingHooks,
    preHandler: administrator,
    schema: {
      description: 'Deactivate a user and revoke their sessions. Administrator access and CSRF protection are required.',
      params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', format: 'uuid' } } },
      response: { 200: userResponseSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema },
    },
  }, async (request, reply) => {
    try {
      const user = await options.users.deactivate(request.params.id)
      if (!user) return reply.code(404).send({ error: 'Not Found' })
      return { user: publicUser(user) }
    } catch (error) {
      if (conflict(error)) return reply.code(409).send({ error: 'User already exists or transition is not allowed' })
      throw error
    }
  })

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/reactivate', {
    onRequest: stateChangingHooks,
    preHandler: administrator,
    schema: {
      description: 'Reactivate a user without restoring prior sessions. Administrator access and CSRF protection are required.',
      params: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string', format: 'uuid' } } },
      response: { 200: userResponseSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema },
    },
  }, async (request, reply) => {
    const user = await options.users.reactivate(request.params.id)
    if (!user) return reply.code(404).send({ error: 'Not Found' })
    return { user: publicUser(user) }
  })
}
