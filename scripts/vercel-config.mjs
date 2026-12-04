export function createVercelConfig(apiOrigin) {
  let url

  try {
    url = new URL(apiOrigin)
  } catch {
    throw new Error('RAILWAY_API_ORIGIN must be an HTTPS origin')
  }

  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) {
    throw new Error('RAILWAY_API_ORIGIN must be an HTTPS origin')
  }

  return {
    installCommand: 'pnpm install --frozen-lockfile',
    buildCommand: 'pnpm --filter @lab/frontend build',
    outputDirectory: 'frontend/dist',
    rewrites: [
      {
        source: '/api/:path*',
        destination: `${url.origin}/api/:path*`,
      },
      {
        source: '/(.*)',
        destination: '/index.html',
      },
    ],
  }
}
