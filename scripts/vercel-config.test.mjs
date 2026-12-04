import assert from 'node:assert/strict'
import test from 'node:test'
import { createVercelConfig } from './vercel-config.mjs'
import { deploymentGatePassed } from './deployment-gate.mjs'
import { deploymentUrlFromCliOutput } from './vercel-deployment-url.mjs'

test('builds Vercel API routing and SPA deep-link rewrites', () => {
  const config = createVercelConfig('https://backend.example.com')

  assert.equal(config.installCommand, 'pnpm install --frozen-lockfile')
  assert.equal(config.buildCommand, 'pnpm --filter @lab/frontend build')
  assert.equal(config.outputDirectory, 'frontend/dist')
  assert.deepEqual(config.rewrites, [
    {
      source: '/api/:path*',
      destination: 'https://backend.example.com/api/:path*',
    },
    {
      source: '/(.*)',
      destination: '/index.html',
    },
  ])
})

test('requires every PR deployment prerequisite to succeed', () => {
  const prerequisites = {
    event: 'pull_request',
    quick: 'success',
    compose: 'success',
    architecture: 'success',
    cloudDev: 'success',
    demo: 'skipped',
  }

  assert.equal(deploymentGatePassed(prerequisites), true)
  for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.equal(deploymentGatePassed({ ...prerequisites, cloudDev: result }), false)
  }
})

test('fails the merge gate when any required local stage is not successful', () => {
  const prerequisites = {
    event: 'pull_request',
    quick: 'success',
    compose: 'success',
    architecture: 'success',
    cloudDev: 'success',
    demo: 'skipped',
  }

  for (const stage of ['quick', 'compose']) {
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      assert.equal(deploymentGatePassed({ ...prerequisites, [stage]: result }), false)
    }
  }
})

test('requires demo deployment to succeed for main releases', () => {
  const prerequisites = {
    event: 'push',
    ref: 'refs/heads/main',
    quick: 'success',
    compose: 'success',
    architecture: 'success',
    cloudDev: 'skipped',
    demo: 'success',
  }

  assert.equal(deploymentGatePassed(prerequisites), true)
  for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.equal(deploymentGatePassed({ ...prerequisites, demo: result }), false)
  }
})

test('manual validation does not require deployment jobs', () => {
  assert.equal(deploymentGatePassed({
    event: 'workflow_dispatch',
    ref: 'refs/heads/main',
    quick: 'success',
    compose: 'success',
    architecture: 'success',
    cloudDev: 'skipped',
    demo: 'skipped',
  }), true)
})

test('rejects a backend URL with a path, query, credentials, or non-HTTPS scheme', () => {
  for (const origin of [
    'http://backend.example.com',
    'https://backend.example.com/api',
    'https://user:password@backend.example.com',
    'https://backend.example.com?debug=true',
  ]) {
    assert.throws(() => createVercelConfig(origin), /HTTPS origin/)
  }
})

test('accepts a deployment URL returned directly by the Vercel CLI', () => {
  assert.equal(
    deploymentUrlFromCliOutput('https://quality-preview.vercel.app\n'),
    'https://quality-preview.vercel.app/',
  )
})

test('extracts the deployment URL from Vercel CLI JSON output', () => {
  assert.equal(
    deploymentUrlFromCliOutput(JSON.stringify({
      status: 'ok',
      deployment: { url: 'https://quality-preview.vercel.app' },
    })),
    'https://quality-preview.vercel.app/',
  )
})

test('rejects invalid or non-Vercel deployment URLs', () => {
  for (const output of [
    'not a URL',
    JSON.stringify({ status: 'ok', deployment: { url: 'https://example.com' } }),
    JSON.stringify({ status: 'ok' }),
  ]) {
    assert.throws(() => deploymentUrlFromCliOutput(output), /deployment URL/)
  }
})
