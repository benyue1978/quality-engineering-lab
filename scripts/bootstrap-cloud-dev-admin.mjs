import { randomBytes, randomUUID } from 'node:crypto'

async function requestJson(apiUrl, path, options) {
  const response = await fetch(new URL(path, `${apiUrl.replace(/\/$/u, '')}/`), {
    ...options,
    redirect: 'error',
  })
  let body
  try {
    body = await response.json()
  } catch {
    body = null
  }
  return { response, body }
}

async function setupIsRequired(apiUrl) {
  const { response, body } = await requestJson(apiUrl, '/api/setup/status')
  if (!response.ok || typeof body?.required !== 'boolean') {
    throw new Error(`Cloud-dev setup status check failed (${response.status}).`)
  }
  return body.required
}

async function main() {
  if (process.env.DEPLOYMENT_ENVIRONMENT !== 'cloud-dev') {
    throw new Error('First-administrator automation is restricted to cloud-dev.')
  }
  const apiUrl = process.env.API_URL
  if (!apiUrl) throw new Error('API_URL is required for cloud-dev setup.')

  if (!(await setupIsRequired(apiUrl))) {
    console.log('Cloud-dev administrator setup is already complete.')
    return
  }

  const csrf = await requestJson(apiUrl, '/api/auth/csrf')
  const token = csrf.body?.token
  const cookieHeaders = csrf.response.headers.getSetCookie?.() ?? [csrf.response.headers.get('set-cookie') ?? '']
  const cookie = cookieHeaders.map((value) => value.split(';', 1)[0]).filter(Boolean).join('; ')
  if (!csrf.response.ok || typeof token !== 'string' || !cookie) {
    throw new Error(`Could not obtain a CSRF token for cloud-dev setup (${csrf.response.status}).`)
  }

  const email = `ci-cloud-dev-${randomUUID()}@example.test`
  const password = randomBytes(32).toString('base64url')
  const created = await requestJson(apiUrl, '/api/setup/admin', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie,
      'x-csrf-token': token,
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify({ email, displayName: 'Cloud-dev Test Administrator', password }),
  })

  if (created.response.status === 201) {
    console.log('Created the cloud-dev test administrator.')
    return
  }
  if (created.response.status === 409 && !(await setupIsRequired(apiUrl))) {
    console.log('Cloud-dev setup was completed by another initializer.')
    return
  }
  throw new Error(`Cloud-dev administrator setup failed (${created.response.status}).`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Cloud-dev administrator setup failed.')
  process.exitCode = 1
})
