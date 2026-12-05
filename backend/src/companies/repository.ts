import type { Pool } from 'pg'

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
}

export interface NewCompany {
  name: string
  ownerUserId: string
  createdByUserId: string
}

export interface NewContact {
  companyId: string
  ownerUserId: string
  createdByUserId: string
  name: string
  email: string | null
}

export interface CompanyRepository {
  listOwned(ownerUserId: string): Promise<CompanySummary[]>
  createCompany(input: NewCompany): Promise<Company>
  findOwnedWithContacts(companyId: string, ownerUserId: string): Promise<CompanyDetail | null>
  createContact(input: NewContact): Promise<Contact | null>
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
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async listOwned(ownerUserId: string) {
    const result = await this.pool.query<CompanyRow>(
      `SELECT company.id::text AS id, company.name,
              count(contact.id)::integer AS "contactCount",
              company.created_at AS "createdAt", company.updated_at AS "updatedAt"
       FROM company
       LEFT JOIN contact ON contact.company_id = company.id
       WHERE company.owner_user_id = $1
       GROUP BY company.id
       ORDER BY company.name, company.created_at, company.id`,
      [ownerUserId],
    )
    return result.rows.map((row) => ({ ...companyRecord(row), contactCount: row.contactCount ?? 0 }))
  }

  async createCompany(input: NewCompany) {
    const result = await this.pool.query<CompanyRow>(
      `INSERT INTO company (name, owner_user_id, created_by_user_id)
       VALUES ($1, $2, $3)
       RETURNING id::text AS id, name, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [input.name, input.ownerUserId, input.createdByUserId],
    )
    return companyRecord(result.rows[0])
  }

  async findOwnedWithContacts(companyId: string, ownerUserId: string) {
    const companyResult = await this.pool.query<CompanyRow>(
      `SELECT id::text AS id, name, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM company WHERE id = $1 AND owner_user_id = $2 LIMIT 1`,
      [companyId, ownerUserId],
    )
    const row = companyResult.rows[0]
    if (!row) return null

    const contactsResult = await this.pool.query<ContactRow>(
      `SELECT id::text AS id, name, email, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM contact WHERE company_id = $1 ORDER BY name, created_at, id`,
      [companyId],
    )
    return { company: companyRecord(row), contacts: contactsResult.rows.map(contactRecord) }
  }

  async createContact(input: NewContact) {
    const result = await this.pool.query<ContactRow>(
      `INSERT INTO contact (company_id, created_by_user_id, name, email)
       SELECT company.id, $3, $4, $5
       FROM company
       WHERE company.id = $1 AND company.owner_user_id = $2
       RETURNING id::text AS id, name, email, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [input.companyId, input.ownerUserId, input.createdByUserId, input.name, input.email],
    )
    const row = result.rows[0]
    return row ? contactRecord(row) : null
  }
}
