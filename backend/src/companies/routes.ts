import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AuthUserRepository } from '../auth/repository.ts'
import { IdempotencyKeyConflictError } from './repository.ts'
import type { CompanyRepository } from './repository.ts'
import { decodeCrmCursor, DEFAULT_PAGE_SIZE, MAX_CURSOR_LENGTH, MAX_PAGE_SIZE } from './pagination.ts'
import type { CrmCursorKind, PageRequest } from './pagination.ts'

interface CompanyRouteOptions {
  users: AuthUserRepository
  companies: CompanyRepository
  sessionSecret: string
}

interface CompanyBody {
  name: string
}

interface ContactBody {
  name: string
  email?: string
}

interface CompanyParams {
  companyId: string
}

interface PageQuery {
  cursor?: string
  limit?: number
}

const errorSchema = {
  type: 'object',
  required: ['error'],
  additionalProperties: false,
  properties: { error: { type: 'string' } },
} as const

const companySchema = {
  type: 'object',
  required: ['id', 'name', 'createdAt', 'updatedAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const

const companySummarySchema = {
  type: 'object',
  required: ['id', 'name', 'contactCount', 'createdAt', 'updatedAt'],
  additionalProperties: false,
  properties: {
    ...companySchema.properties,
    contactCount: { type: 'integer', minimum: 0 },
  },
} as const

const contactSchema = {
  type: 'object',
  required: ['id', 'name', 'email', 'createdAt', 'updatedAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    email: { anyOf: [{ type: 'string', format: 'email' }, { type: 'null' }] },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const

const companyListResponse = {
  type: 'object',
  required: ['companies', 'nextCursor'],
  additionalProperties: false,
  properties: {
    companies: { type: 'array', items: companySummarySchema },
    nextCursor: {
      anyOf: [{ type: 'string', description: 'An opaque cursor protected with authenticated encryption using a server-held key.' }, { type: 'null' }],
    },
  },
} as const

const companyResponse = {
  type: 'object',
  required: ['company'],
  additionalProperties: false,
  properties: { company: companySchema },
} as const

const companyDetailResponse = {
  type: 'object',
  required: ['company', 'contacts', 'nextCursor'],
  additionalProperties: false,
  properties: {
    company: companySchema,
    contacts: { type: 'array', items: contactSchema },
    nextCursor: {
      anyOf: [{ type: 'string', description: 'An opaque cursor protected with authenticated encryption using a server-held key.' }, { type: 'null' }],
    },
  },
} as const

const contactResponse = {
  type: 'object',
  required: ['contact'],
  additionalProperties: false,
  properties: { contact: contactSchema },
} as const

const companyBodySchema = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: { name: { type: 'string', minLength: 1, maxLength: 200 } },
} as const

const contactBodySchema = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 200 },
    email: { type: 'string', minLength: 1, maxLength: 254, format: 'email' },
  },
} as const

const companyParamsSchema = {
  type: 'object',
  required: ['companyId'],
  additionalProperties: false,
  properties: { companyId: { type: 'string', format: 'uuid' } },
} as const

const idempotencyHeadersSchema = {
  type: 'object',
  required: ['idempotency-key'],
  properties: { 'idempotency-key': { type: 'string', format: 'uuid' } },
  additionalProperties: true,
} as const

const pageQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cursor: {
      type: 'string',
      minLength: 1,
      maxLength: MAX_CURSOR_LENGTH,
      description: 'An opaque cursor protected with authenticated encryption, returned by the previous page.',
    },
    limit: { type: 'integer', minimum: 1, maximum: MAX_PAGE_SIZE },
  },
} as const

function pageRequest(kind: CrmCursorKind, query: PageQuery, sessionSecret: string): PageRequest | null {
  const cursor = query.cursor === undefined ? null : decodeCrmCursor(kind, query.cursor, sessionSecret)
  if (query.cursor !== undefined && !cursor) return null
  return { limit: query.limit ?? DEFAULT_PAGE_SIZE, cursor }
}

function normalizedName(value: string) {
  const name = value.trim()
  return name.length > 0 && name.length <= 200 ? name : null
}

function normalizedEmail(value: string | undefined) {
  if (value === undefined) return null
  const email = value.trim().toLowerCase()
  return email.length > 0 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
    ? email
    : undefined
}

function requireUser(options: CompanyRouteOptions) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = request.session.get('userId')
    if (!userId) return reply.code(401).send({ error: 'Authentication required' })

    const user = await options.users.findById(userId)
    const authVersion = request.session.get('authVersion') ?? 0
    if (!user || user.authVersion !== authVersion) {
      await request.session.destroy()
      return reply.code(401).send({ error: 'Authentication required' })
    }
  }
}

function rejectCrossSite(request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) {
  const fetchSite = request.headers['sec-fetch-site']
  if (fetchSite !== undefined && fetchSite !== 'same-origin') {
    void reply.code(403).send({ error: 'Forbidden' })
    return
  }
  done()
}

function rejectUnexpectedBodyFields(allowedFields: readonly string[]) {
  return (request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) => {
    const body = request.body
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      done()
      return
    }
    if (Object.keys(body).some((field) => !allowedFields.includes(field))) {
      void reply.code(400).send({ error: 'Invalid request body' })
      return
    }
    done()
  }
}

export function registerCompanyRoutes(app: FastifyInstance, options: CompanyRouteOptions) {
  const authenticated = requireUser(options)
  const csrfProtection = (request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) => {
    app.csrfProtection(request, reply, done)
  }
  const stateChangingHooks = [authenticated, rejectCrossSite, csrfProtection]

  app.addHook('onRequest', (request, reply, done) => {
    if (request.url.startsWith('/api/companies')) reply.header('Cache-Control', 'no-store')
    done()
  })

  app.get<{ Querystring: PageQuery }>('/api/companies', {
    onRequest: [authenticated],
    schema: {
      description: `List companies owned by the authenticated user in stable, cursor-based pages. Results are ordered by name and ID; limit defaults to ${DEFAULT_PAGE_SIZE} and cannot exceed ${MAX_PAGE_SIZE}.`,
      querystring: pageQuerySchema,
      response: {
        200: companyListResponse,
        400: errorSchema,
        401: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const page = pageRequest('companies', request.query, options.sessionSecret)
    if (!page) return reply.code(400).send({ error: 'Invalid pagination cursor' })
    const ownerUserId = request.session.get('userId')!
    const result = await options.companies.listOwned(ownerUserId, page)
    return { companies: result.items, nextCursor: result.nextCursor }
  })

  app.post<{ Body: CompanyBody }>('/api/companies', {
    onRequest: stateChangingHooks,
    preValidation: [rejectUnexpectedBodyFields(['name'])],
    schema: {
      description: 'Create a company owned and created by the authenticated user. CSRF protection and a UUID Idempotency-Key are required. Retrying the same key and body replays the original company; reusing the key with a different body returns 409.',
      headers: idempotencyHeadersSchema,
      body: companyBodySchema,
      response: {
        201: companyResponse,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        409: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const name = normalizedName(request.body.name)
    if (!name) return reply.code(400).send({ error: 'Invalid company name' })
    const ownerUserId = request.session.get('userId')!
    let company
    try {
      company = await options.companies.createCompany({
        name,
        ownerUserId,
        createdByUserId: ownerUserId,
        idempotencyKey: request.headers['idempotency-key'] as string,
      })
    } catch (error) {
      if (error instanceof IdempotencyKeyConflictError) {
        return reply.code(409).send({ error: 'Idempotency key was used for a different request' })
      }
      throw error
    }
    return reply.code(201).send({ company })
  })

  app.get<{ Params: CompanyParams; Querystring: PageQuery }>('/api/companies/:companyId', {
    onRequest: [authenticated],
    schema: {
      description: `Read an owned company and one cursor-based page of contacts ordered by name and ID. The limit defaults to ${DEFAULT_PAGE_SIZE} and cannot exceed ${MAX_PAGE_SIZE}.`,
      params: companyParamsSchema,
      querystring: pageQuerySchema,
      response: {
        200: companyDetailResponse,
        400: errorSchema,
        401: errorSchema,
        404: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const page = pageRequest('contacts', request.query, options.sessionSecret)
    if (!page) return reply.code(400).send({ error: 'Invalid pagination cursor' })
    const ownerUserId = request.session.get('userId')!
    const detail = await options.companies.findOwnedWithContacts(request.params.companyId, ownerUserId, page)
    if (!detail) return reply.code(404).send({ error: 'Not Found' })
    return detail
  })

  app.post<{ Params: CompanyParams; Body: ContactBody }>('/api/companies/:companyId/contacts', {
    onRequest: stateChangingHooks,
    preValidation: [rejectUnexpectedBodyFields(['name', 'email'])],
    schema: {
      description: 'Add a contact to an owned company. The authenticated user is recorded as creator. CSRF protection and a UUID Idempotency-Key are required. Retrying the same key and body replays the original contact; reusing the key with a different body returns 409.',
      headers: idempotencyHeadersSchema,
      params: companyParamsSchema,
      body: contactBodySchema,
      response: {
        201: contactResponse,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        409: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const name = normalizedName(request.body.name)
    const email = normalizedEmail(request.body.email)
    if (!name || email === undefined) return reply.code(400).send({ error: 'Invalid contact details' })
    const ownerUserId = request.session.get('userId')!
    let contact
    try {
      contact = await options.companies.createContact({
        companyId: request.params.companyId,
        ownerUserId,
        createdByUserId: ownerUserId,
        idempotencyKey: request.headers['idempotency-key'] as string,
        name,
        email,
      })
    } catch (error) {
      if (error instanceof IdempotencyKeyConflictError) {
        return reply.code(409).send({ error: 'Idempotency key was used for a different request' })
      }
      throw error
    }
    if (!contact) return reply.code(404).send({ error: 'Not Found' })
    return reply.code(201).send({ contact })
  })
}
