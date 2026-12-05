import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AuthUserRepository } from '../auth/repository.ts'
import type { CompanyRepository } from './repository.ts'

interface CompanyRouteOptions {
  users: AuthUserRepository
  companies: CompanyRepository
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
  required: ['companies'],
  additionalProperties: false,
  properties: { companies: { type: 'array', items: companySummarySchema } },
} as const

const companyResponse = {
  type: 'object',
  required: ['company'],
  additionalProperties: false,
  properties: { company: companySchema },
} as const

const companyDetailResponse = {
  type: 'object',
  required: ['company', 'contacts'],
  additionalProperties: false,
  properties: {
    company: companySchema,
    contacts: { type: 'array', items: contactSchema },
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

  app.get('/api/companies', {
    onRequest: [authenticated],
    schema: {
      description: 'List companies owned by the authenticated user.',
      response: {
        200: companyListResponse,
        401: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request) => {
    const ownerUserId = request.session.get('userId')!
    return { companies: await options.companies.listOwned(ownerUserId) }
  })

  app.post<{ Body: CompanyBody }>('/api/companies', {
    onRequest: stateChangingHooks,
    preValidation: [rejectUnexpectedBodyFields(['name'])],
    schema: {
      description: 'Create a company owned and created by the authenticated user. CSRF protection is required.',
      body: companyBodySchema,
      response: {
        201: companyResponse,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const name = normalizedName(request.body.name)
    if (!name) return reply.code(400).send({ error: 'Invalid company name' })
    const ownerUserId = request.session.get('userId')!
    const company = await options.companies.createCompany({
      name,
      ownerUserId,
      createdByUserId: ownerUserId,
    })
    return reply.code(201).send({ company })
  })

  app.get<{ Params: CompanyParams }>('/api/companies/:companyId', {
    onRequest: [authenticated],
    schema: {
      description: 'Read an owned company and its contacts.',
      params: companyParamsSchema,
      response: {
        200: companyDetailResponse,
        400: errorSchema,
        401: errorSchema,
        404: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const ownerUserId = request.session.get('userId')!
    const detail = await options.companies.findOwnedWithContacts(request.params.companyId, ownerUserId)
    if (!detail) return reply.code(404).send({ error: 'Not Found' })
    return detail
  })

  app.post<{ Params: CompanyParams; Body: ContactBody }>('/api/companies/:companyId/contacts', {
    onRequest: stateChangingHooks,
    preValidation: [rejectUnexpectedBodyFields(['name', 'email'])],
    schema: {
      description: 'Add a contact to an owned company. The authenticated user is recorded as creator. CSRF protection is required.',
      params: companyParamsSchema,
      body: contactBodySchema,
      response: {
        201: contactResponse,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    const name = normalizedName(request.body.name)
    const email = normalizedEmail(request.body.email)
    if (!name || email === undefined) return reply.code(400).send({ error: 'Invalid contact details' })
    const ownerUserId = request.session.get('userId')!
    const contact = await options.companies.createContact({
      companyId: request.params.companyId,
      ownerUserId,
      createdByUserId: ownerUserId,
      name,
      email,
    })
    if (!contact) return reply.code(404).send({ error: 'Not Found' })
    return reply.code(201).send({ contact })
  })
}
