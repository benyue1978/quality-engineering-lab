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

export function encodeCrmCursor(kind: CrmCursorKind, cursor: CrmCursor) {
  return Buffer.from(JSON.stringify({
    kind,
    id: cursor.id,
    name: cursor.name,
  })).toString('base64url')
}

export function decodeCrmCursor(kind: CrmCursorKind, value: string): CrmCursor | null {
  if (value.length === 0 || value.length > MAX_CURSOR_LENGTH || !/^[a-z0-9_-]+$/iu.test(value)) return null

  try {
    const bytes = Buffer.from(value, 'base64url')
    if (bytes.toString('base64url') !== value) return null
    const parsed: unknown = JSON.parse(bytes.toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null

    const record = parsed as Record<string, unknown>
    if (record.kind !== kind || typeof record.id !== 'string' || !uuidPattern.test(record.id)) return null
    if (typeof record.name !== 'string' || record.name.trim().length === 0 || record.name.length > 200) return null
    return { id: record.id, name: record.name }
  } catch {
    return null
  }
}
