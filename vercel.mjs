import { createVercelConfig } from './scripts/vercel-config.mjs'

const apiOrigin = process.env.RAILWAY_API_ORIGIN
if (!apiOrigin) {
  throw new Error('RAILWAY_API_ORIGIN is required to configure the Vercel API rewrite')
}

export const config = createVercelConfig(apiOrigin)
