import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

export type CrmCursorKind = 'companies' | 'contacts'

export interface CrmCursor {
  id: string
  name: string
}

export interface PageRequest {
  limit: number
  cursor: CrmCursor | null
}

export interface PageResult<T> {
  items: T[]
  nextCursor: string | null
}

export const DEFAULT_PAGE_SIZE = 50
export const MAX_PAGE_SIZE = 50
export const MAX_CURSOR_LENGTH = 2048

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const cursorVersion = 1
const ivLength = 12
const authTagLength = 16
const cursorKeyContext = 'quality-engineering-lab/crm-pagination-cursor/v1'

function cursorKey(sessionSecret: string) {
  return createHmac('sha256', sessionSecret).update(cursorKeyContext).digest()
}

function cursorAad(kind: CrmCursorKind) {
  return Buffer.from(`${cursorKeyContext}:${kind}`)
}

export function encodeCrmCursor(kind: CrmCursorKind, cursor: CrmCursor, sessionSecret: string) {
  const iv = randomBytes(ivLength)
  const cipher = createCipheriv('aes-256-gcm', cursorKey(sessionSecret), iv)
  cipher.setAAD(cursorAad(kind))
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify({
      kind,
      id: cursor.id,
      name: cursor.name,
    }), 'utf8'),
    cipher.final(),
  ])

  return Buffer.concat([
    Buffer.from([cursorVersion]),
    iv,
    cipher.getAuthTag(),
    encrypted,
  ]).toString('base64url')
}

export function decodeCrmCursor(kind: CrmCursorKind, value: string, sessionSecret: string): CrmCursor | null {
  if (value.length === 0 || value.length > MAX_CURSOR_LENGTH || !/^[a-z0-9_-]+$/iu.test(value)) return null

  try {
    const bytes = Buffer.from(value, 'base64url')
    if (bytes.toString('base64url') !== value || bytes.length <= 1 + ivLength + authTagLength) return null
    if (bytes[0] !== cursorVersion) return null

    const iv = bytes.subarray(1, 1 + ivLength)
    const authTag = bytes.subarray(1 + ivLength, 1 + ivLength + authTagLength)
    const encrypted = bytes.subarray(1 + ivLength + authTagLength)
    const decipher = createDecipheriv('aes-256-gcm', cursorKey(sessionSecret), iv)
    decipher.setAAD(cursorAad(kind))
    decipher.setAuthTag(authTag)
    const plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
    const parsed: unknown = JSON.parse(plaintext)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null

    const record = parsed as Record<string, unknown>
    if (record.kind !== kind || typeof record.id !== 'string' || !uuidPattern.test(record.id)) return null
    if (typeof record.name !== 'string' || record.name.trim().length === 0 || record.name.length > 200) return null
    return { id: record.id, name: record.name }
  } catch {
    return null
  }
}
