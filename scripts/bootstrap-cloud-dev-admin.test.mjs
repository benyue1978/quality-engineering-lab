import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { test } from 'node:test'

const run = promisify(execFile)
const script = new URL('./bootstrap-cloud-dev-admin.mjs', import.meta.url)

async function withApi(handler, operation) {
  const requests = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    requests.push({ method: request.method, url: request.url, body })
    await handler({ request, response, requests, body })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  try {
    await operation(`http://127.0.0.1:${address.port}`, requests)
  } finally {
    server.close()
    await once(server, 'close')
  }
}

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

async function execute(apiUrl, environment = 'cloud-dev') {
  return run(process.execPath, [script.pathname], {
    env: { ...process.env, API_URL: apiUrl, DEPLOYMENT_ENVIRONMENT: environment },
    timeout: 10_000,
  })
}

test('cloud-dev bootstrap exits without account work after setup is closed', async () => {
  await withApi(({ response, requests }) => {
    assert.deepEqual(requests.map(({ method, url }) => `${method} ${url}`), ['GET /api/setup/status'])
    json(response, 200, { required: false })
  }, async (apiUrl, requests) => {
    const result = await execute(apiUrl)
    assert.equal(requests.length, 1)
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /password|@example\.test/iu)
  })
})

test('cloud-dev bootstrap creates a random administrator without printing credentials', async () => {
  let createdCredentials
  const requests = []
  await withApi(({ request, response, requests: received, body }) => {
    requests.push(...received.slice(requests.length))
    if (request.url === '/api/setup/status') return json(response, 200, { required: true })
    if (request.url === '/api/auth/csrf') {
      response.writeHead(200, { 'set-cookie': 'lab.sid=temporary-session; Path=/; HttpOnly', 'content-type': 'application/json' })
      return response.end(JSON.stringify({ token: 'temporary-csrf-token' }))
    }
    if (request.url === '/api/setup/admin' && !createdCredentials) {
      const payload = JSON.parse(body)
      assert.match(payload.email, /^ci-cloud-dev-[a-f0-9-]+@example\.test$/u)
      assert.ok(payload.password.length >= 32)
      createdCredentials = payload
      return json(response, 201, { user: { id: 'safe-id', role: 'admin' } })
    }
    throw new Error(`Unexpected request: ${request.method} ${request.url}`)
  }, async (apiUrl) => {
    const result = await execute(apiUrl)
    const output = `${result.stdout}${result.stderr}`
    assert.ok(createdCredentials, 'the setup request included generated credentials')
    assert.ok(requests.some(({ method, url }) => method === 'POST' && url === '/api/setup/admin'))
    assert.ok(requests[2].body.includes(createdCredentials.email))
    assert.ok(requests[2].body.includes(createdCredentials.password))
    assert.equal(output.includes(createdCredentials.email), false)
    assert.equal(output.includes(createdCredentials.password), false)
  })
})

test('cloud-dev bootstrap accepts a competing initializer after verifying setup closed', async () => {
  let statusChecks = 0
  await withApi(({ request, response }) => {
    if (request.url === '/api/setup/status') {
      statusChecks += 1
      return json(response, 200, { required: statusChecks === 1 })
    }
    if (request.url === '/api/auth/csrf') {
      response.writeHead(200, { 'set-cookie': 'lab.sid=temporary-session; Path=/; HttpOnly', 'content-type': 'application/json' })
      return response.end(JSON.stringify({ token: 'temporary-csrf-token' }))
    }
    if (request.url === '/api/setup/admin') return json(response, 409, { error: 'Initial administrator setup is complete.' })
    throw new Error(`Unexpected request: ${request.method} ${request.url}`)
  }, async (apiUrl) => {
    await execute(apiUrl)
    assert.equal(statusChecks, 2)
  })
})

test('cloud-dev bootstrap refuses to run in demo and makes no API request', async () => {
  await withApi(() => {
    assert.fail('the deployment environment guard must run before contacting the API')
  }, async (apiUrl) => {
    await assert.rejects(execute(apiUrl, 'demo'))
  })
})
