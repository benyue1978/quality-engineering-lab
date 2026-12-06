import type { Pool } from 'pg'
import { encodeCrmCursor } from './pagination.ts'
import type { PageRequest, PageResult } from './pagination.ts'

export interface Company {
  id: string
  name: string
  createdAt: Date
  updatedAt: Date
}

export interface CompanySummary extends Company {
  contactCount: number
}

export interface Contact {
  id: string
  name: string
  email: string | null
  createdAt: Date
  updatedAt: Date
}

export interface CompanyDetail {
  company: Company
  contacts: Contact[]
  nextCursor: string | null
}

export interface NewCompany {
  name: string
  ownerUserId: string
  createdByUserId: string
  idempotencyKey: string
}

export interface NewContact {
  companyId: string
  ownerUserId: string
  createdByUserId: string
  idempotencyKey: string
  name: string
  email: string | null
}

export interface CompanyRepository {
  listOwned(ownerUserId: string, page: PageRequest): Promise<PageResult<CompanySummary>>
  createCompany(input: NewCompany): Promise<Company>
  findOwnedWithContacts(companyId: string, ownerUserId: string, page: PageRequest): Promise<CompanyDetail | null>
  createContact(input: NewContact): Promise<Contact | null>
}

export class IdempotencyKeyConflictError extends Error {
  constructor() {
    super('Idempotency key was already used for a different request')
    this.name = 'IdempotencyKeyConflictError'
  }
}

interface CompanyRow {
  id: string
  name: string
  createdAt: Date
  updatedAt: Date
  contactCount?: number
}

interface ContactRow {
  id: string
  companyId?: string
  name: string
  email: string | null
  createdAt: Date
  updatedAt: Date
}

function companyRecord(row: CompanyRow): Company {
  return { id: row.id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt }
}

function contactRecord(row: ContactRow): Contact {
  return { id: row.id, name: row.name, email: row.email, createdAt: row.createdAt, updatedAt: row.updatedAt }
}

export class PostgresCompanyRepository implements CompanyRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>, private readonly sessionSecret: string) {}

  async listOwned(ownerUserId: string, page: PageRequest): Promise<PageResult<CompanySummary>> {
    const result = page.cursor
      ? await this.pool.query<CompanyRow>(
        `SELECT id::text AS id, name, contact_count AS "contactCount",
                created_at AS "createdAt", updated_at AS "updatedAt"
         FROM company
         WHERE owner_user_id = $1 AND (name, id) > ($2, $3)
         ORDER BY name, id LIMIT $4`,
        [ownerUserId, page.cursor.name, page.cursor.id, page.limit + 1],
      )
      : await this.pool.query<CompanyRow>(
        `SELECT id::text AS id, name, contact_count AS "contactCount",
                created_at AS "createdAt", updated_at AS "updatedAt"
         FROM company WHERE owner_user_id = $1
         ORDER BY name, id LIMIT $2`,
        [ownerUserId, page.limit + 1],
      )
    const hasNext = result.rows.length > page.limit
    const rows = hasNext ? result.rows.slice(0, page.limit) : result.rows
    const last = rows.at(-1)
    return {
      items: rows.map((row) => ({ ...companyRecord(row), contactCount: row.contactCount ?? 0 })),
      nextCursor: hasNext && last ? encodeCrmCursor('companies', last, this.sessionSecret) : null,
    }
  }

  async createCompany(input: NewCompany) {
    const result = await this.pool.query<CompanyRow>(
      `INSERT INTO company (name, owner_user_id, created_by_user_id, idempotency_key)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (owner_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id::text AS id, name, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [input.name, input.ownerUserId, input.createdByUserId, input.idempotencyKey],
    )
    const inserted = result.rows[0]
    if (inserted) return companyRecord(inserted)

    const existingResult = await this.pool.query<CompanyRow>(
      `SELECT id::text AS id, name, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM company WHERE owner_user_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [input.ownerUserId, input.idempotencyKey],
    )
    const existing = existingResult.rows[0]
    if (!existing) throw new Error('Company idempotency record could not be found')
    if (existing.name !== input.name) throw new IdempotencyKeyConflictError()
    return companyRecord(existing)
  }

  async findOwnedWithContacts(companyId: string, ownerUserId: string, page: PageRequest): Promise<CompanyDetail | null> {
    const companyResult = await this.pool.query<CompanyRow>(
      `SELECT id::text AS id, name, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM company WHERE id = $1 AND owner_user_id = $2 LIMIT 1`,
      [companyId, ownerUserId],
    )
    const row = companyResult.rows[0]
    if (!row) return null

    const contactsResult = page.cursor
      ? await this.pool.query<ContactRow>(
        `SELECT id::text AS id, name, email, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM contact WHERE company_id = $1 AND (name, id) > ($2, $3)
         ORDER BY name, id LIMIT $4`,
        [companyId, page.cursor.name, page.cursor.id, page.limit + 1],
      )
      : await this.pool.query<ContactRow>(
        `SELECT id::text AS id, name, email, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM contact WHERE company_id = $1 ORDER BY name, id LIMIT $2`,
        [companyId, page.limit + 1],
      )
    const hasNext = contactsResult.rows.length > page.limit
    const contacts = hasNext ? contactsResult.rows.slice(0, page.limit) : contactsResult.rows
    const last = contacts.at(-1)
    return {
      company: companyRecord(row),
      contacts: contacts.map(contactRecord),
      nextCursor: hasNext && last ? encodeCrmCursor('contacts', last, this.sessionSecret) : null,
    }
  }

  async createContact(input: NewContact) {
    const result = await this.pool.query<ContactRow>(
      `INSERT INTO contact (company_id, created_by_user_id, name, email, idempotency_key)
       SELECT company.id, $3, $4, $5, $6
       FROM company
       WHERE company.id = $1 AND company.owner_user_id = $2
       ON CONFLICT (created_by_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id::text AS id, name, email, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [input.companyId, input.ownerUserId, input.createdByUserId, input.name, input.email, input.idempotencyKey],
    )
    const inserted = result.rows[0]
    if (inserted) return contactRecord(inserted)

    const existingResult = await this.pool.query<ContactRow>(
      `SELECT id::text AS id, company_id::text AS "companyId", name, email,
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM contact WHERE created_by_user_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [input.createdByUserId, input.idempotencyKey],
    )
    const existing = existingResult.rows[0]
    if (!existing) return null
    if (existing.companyId !== input.companyId.toLowerCase() || existing.name !== input.name || existing.email !== input.email) {
      throw new IdempotencyKeyConflictError()
    }
    return contactRecord(existing)
  }
}
