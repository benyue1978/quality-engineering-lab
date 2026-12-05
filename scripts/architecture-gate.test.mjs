import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { deploymentGatePassed } from './deployment-gate.mjs'

const events = [
  { event: 'pull_request', cloudDev: 'success', demo: 'skipped' },
  { event: 'push', ref: 'refs/heads/main', cloudDev: 'skipped', demo: 'success' },
  { event: 'workflow_dispatch', cloudDev: 'skipped', demo: 'skipped' },
]

test('requires architecture success across all Merge gate events', () => {
  for (const event of events) {
    const otherwisePassing = { ...event, quick: 'success', compose: 'success' }
    assert.equal(deploymentGatePassed({ ...otherwisePassing, architecture: 'success' }), true)
    for (const architecture of ['failure', 'cancelled', 'skipped', undefined, '']) {
      assert.equal(
        deploymentGatePassed({ ...otherwisePassing, architecture }),
        false,
        `${event.event}: architecture=${architecture}`,
      )
    }
  }
})

test('the gate CLI fails when architecture did not succeed', () => {
  const gate = fileURLToPath(new URL('./deployment-gate.mjs', import.meta.url))
  const base = { GITHUB_EVENT_NAME: 'workflow_dispatch', QUICK_RESULT: 'success', COMPOSE_RESULT: 'success' }
  const passing = spawnSync(process.execPath, [gate], {
    env: { ...base, ARCHITECTURE_RESULT: 'success' },
    encoding: 'utf8',
  })
  assert.equal(passing.status, 0, passing.stderr)
  for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
    const env = result ? { ...base, ARCHITECTURE_RESULT: result } : base
    const failing = spawnSync(process.execPath, [gate], { env, encoding: 'utf8' })
    assert.equal(failing.status, 1, `architecture=${result}\n${failing.stdout}\n${failing.stderr}`)
    assert.match(failing.stdout, /Merge gate: failed/)
  }
})

test('the real workflow wires architecture into deployment and the Merge gate', () => {
  const path = new URL('../.github/workflows/ci.yml', import.meta.url)
  const { jobs, on } = parse(readFileSync(path, 'utf8'))
  assert.deepEqual(on, { push: { branches: ['main'] }, pull_request: { branches: ['main'] }, workflow_dispatch: null })

  const architecture = jobs.architecture
  assert.equal(architecture?.name, 'Architecture verification')
  assert.equal(architecture.needs, undefined)
  assert.equal(architecture.environment, undefined)
  assert.deepEqual(architecture.permissions, { contents: 'read' })
  assert.doesNotMatch(JSON.stringify(architecture), /\bsecrets\s*\./)
  assert.ok(architecture.steps.some(({ run }) => run?.includes('docker run')))
  assert.ok(architecture.steps.some(({ with: options }) => options?.name === 'architecture-results'))

  assert.deepEqual(jobs.deploy.needs, ['quick', 'compose', 'architecture'])
  assert.equal(jobs.deploy.if.replace(/\s+/g, ' ').trim(),
    "${{ needs.architecture.result == 'success' && (github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main')) }}")

  const mergeGate = jobs['merge-gate']
  assert.deepEqual(mergeGate.needs, ['quick', 'compose', 'architecture', 'deploy'])
  assert.equal(mergeGate.name, 'Merge gate')
  assert.equal(mergeGate.if, 'always()')
  assert.equal(mergeGate.env.ARCHITECTURE_RESULT, '${{ needs.architecture.result }}')
  assert.ok(mergeGate.steps.some(({ run }) => run?.includes('node scripts/deployment-gate.mjs')))
})
