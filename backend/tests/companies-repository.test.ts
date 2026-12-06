import { expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import { PostgresCompanyRepository } from '../src/companies/repository.ts'

it('replays a contact for an equivalent uppercase company UUID', async () => {
  const companyId = '3b1520c7-30aa-4222-9963-b62c8da65dd6'
  const contactId = '097e1987-6f67-40f1-8c9e-147f6e7c846b'
  const createdAt = new Date('2026-12-05T10:00:00.000Z')
  const query = vi.fn()
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      id: contactId,
      companyId,
      name: 'Maya Chen',
      email: null,
      createdAt,
      updatedAt: createdAt,
    }] })
  const repository = new PostgresCompanyRepository(
    { query } as unknown as Pick<Pool, 'query'>,
    'test-session-secret-that-is-at-least-thirty-two-characters',
  )

  await expect(repository.createContact({
    companyId: companyId.toUpperCase(),
    ownerUserId: '6d535e73-1805-4311-953f-a894c0f4ddf2',
    createdByUserId: '6d535e73-1805-4311-953f-a894c0f4ddf2',
    idempotencyKey: '8e4c3039-16ce-4c36-920e-9ef27eced3b0',
    name: 'Maya Chen',
    email: null,
  })).resolves.toEqual({
    id: contactId,
    name: 'Maya Chen',
    email: null,
    createdAt,
    updatedAt: createdAt,
  })
})
