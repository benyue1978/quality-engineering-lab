import { randomBytes } from 'node:crypto'
import argon2 from 'argon2'

export const dummyPasswordHash = await argon2.hash(randomBytes(32).toString('hex'), {
  type: argon2.argon2id,
})

export async function verifyPassword(hash: string, password: string) {
  try {
    return await argon2.verify(hash, password)
  } catch {
    return false
  }
}
