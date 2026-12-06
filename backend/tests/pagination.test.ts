import { describe, expect, it } from 'vitest'
import { decodeCrmCursor, encodeCrmCursor } from '../src/companies/pagination.ts'

const sessionSecret = 'a-session-secret-that-is-at-least-thirty-two-characters'
const cursor = {
  id: '21a36c48-1495-47f7-b7ab-65752d665ca9',
  name: 'Northstar Fieldworks — Private Boundary',
}

describe('CRM pagination cursors', () => {
  it('hides boundary names and record IDs while retaining stable pagination data', () => {
    const value = encodeCrmCursor('companies', cursor, sessionSecret)

    expect(value).not.toContain(cursor.name)
    expect(value).not.toContain(cursor.id)
    const decodedBase64 = Buffer.from(value, 'base64url').toString('utf8')
    expect(decodedBase64).not.toContain(cursor.name)
    expect(decodedBase64).not.toContain(cursor.id)
    expect(decodeCrmCursor('companies', value, sessionSecret)).toEqual(cursor)
  })

  it('rejects cursors from another resource, secret, or modified payload', () => {
    const value = encodeCrmCursor('companies', cursor, sessionSecret)
    const bytes = Buffer.from(value, 'base64url')
    bytes[13] ^= 1
    const modified = bytes.toString('base64url')

    expect(decodeCrmCursor('contacts', value, sessionSecret)).toBeNull()
    expect(decodeCrmCursor('companies', value, `${sessionSecret}-other`)).toBeNull()
    expect(decodeCrmCursor('companies', modified, sessionSecret)).toBeNull()
  })

  it('rejects malformed, oversized, and non-canonical cursor values', () => {
    const canonicalBytes = Buffer.alloc(31)
    const canonical = canonicalBytes.toString('base64url')
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const finalCharacter = alphabet.indexOf(canonical.at(-1)!)
    const nonCanonical = `${canonical.slice(0, -1)}${alphabet[finalCharacter + 1]}`

    expect(decodeCrmCursor('companies', '', sessionSecret)).toBeNull()
    expect(decodeCrmCursor('companies', 'a'.repeat(2049), sessionSecret)).toBeNull()
    expect(decodeCrmCursor('companies', 'not/base64', sessionSecret)).toBeNull()
    expect(Buffer.from(nonCanonical, 'base64url')).toEqual(canonicalBytes)
    expect(Buffer.from(nonCanonical, 'base64url').toString('base64url')).toBe(canonical)
    expect(decodeCrmCursor('companies', nonCanonical, sessionSecret)).toBeNull()
  })
})
