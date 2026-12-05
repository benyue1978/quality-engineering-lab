import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse } from 'yaml'

const [workflowSource, railwaySource, composeSource, devSource, upSource, testComposeSource] = await Promise.all([
  readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'),
  readFile(new URL('../.railway/railway.ts', import.meta.url), 'utf8'),
  readFile(new URL('../compose.yaml', import.meta.url), 'utf8'),
  readFile(new URL('./dev.sh', import.meta.url), 'utf8'),
  readFile(new URL('./up.sh', import.meta.url), 'utf8'),
  readFile(new URL('./test-compose.sh', import.meta.url), 'utf8'),
])
const workflow = parse(workflowSource)

function deploymentSteps() {
  return workflow.jobs.deploy.steps
}

test('provisions both demo users in the one-shot Railway migration service', () => {
  assert.match(railwaySource, /deploy:\s*\{ restartPolicyType:\s*"NEVER" \}/)
  assert.match(railwaySource, /start:\s*"node \/app\/database\/src\/migrate\.ts && node \/app\/database\/src\/provision-demo-users\.ts"/)
})

test('syncs environment-specific credentials through stdin before deployment', () => {
  const steps = deploymentSteps()
  const syncIndex = steps.findIndex(({ name }) => name === 'Sync authentication variables to Railway')
  const railwayIndex = steps.findIndex(({ name }) => name === 'Deploy Railway migration service and backend')
  const syncStep = steps[syncIndex]

  assert.ok(syncIndex > 0)
  assert.ok(railwayIndex > syncIndex)
  assert.match(syncStep.run, /--stdin/)
  assert.match(syncStep.run, /--skip-deploys/)
  assert.match(syncStep.run, /> \/dev\/null/)
  assert.match(syncStep.run, /DEMO_USER_ONE_EMAIL DEMO_USER_ONE_PASSWORD DEMO_USER_TWO_EMAIL DEMO_USER_TWO_PASSWORD/)
  assert.match(syncStep.run, /set_railway_variable SESSION_SECRET "\$SESSION_SECRET" "\$RAILWAY_SERVICE_ID"/)
  assert.match(syncStep.run, /set_railway_variable TRUST_PROXY true "\$RAILWAY_SERVICE_ID"/)
  assert.doesNotMatch(syncStep.run, /echo .*\$value|echo .*\$SESSION_SECRET|railway variable set[^\n]*=/)
  for (const variable of [
    'DEMO_USER_ONE_EMAIL', 'DEMO_USER_TWO_EMAIL',
  ]) assert.ok(syncStep.env[variable]?.startsWith('${{ vars.'))
  for (const secret of [
    'SESSION_SECRET', 'DEMO_USER_ONE_PASSWORD', 'DEMO_USER_TWO_PASSWORD',
  ]) assert.ok(syncStep.env[secret]?.startsWith('${{ secrets.'))
})

test('keeps migration, backend, Vercel, and read-only smoke deployment order', () => {
  const steps = deploymentSteps()
  const railwayStep = steps.find(({ name }) => name === 'Deploy Railway migration service and backend')
  const vercelIndex = steps.findIndex(({ name }) => name === 'Deploy Vercel frontend')
  const smokeIndex = steps.findIndex(({ name }) => name === 'Run read-only cloud smoke tests')

  assert.ok(railwayStep)
  assert.match(railwayStep.run, /deploy_service "\$RAILWAY_MIGRATION_SERVICE_ID"[\s\S]*deploy_service "\$RAILWAY_SERVICE_ID"/)
  assert.ok(vercelIndex > steps.indexOf(railwayStep))
  assert.ok(smokeIndex > vercelIndex)
  assert.equal(steps[smokeIndex].env.DEMO_USER_ONE_PASSWORD, undefined)
  assert.equal(steps[smokeIndex].env.SESSION_SECRET, undefined)
})

test('requires a runtime session secret and generates local-only ephemeral secrets', () => {
  const compose = parse(composeSource)
  assert.equal(compose.services.backend.environment.SESSION_SECRET, '${SESSION_SECRET:-}')
  assert.match(devSource, /SESSION_SECRET=.*randomBytes\(48\)/)
  assert.match(upSource, /SESSION_SECRET=.*randomBytes\(48\)/)
  assert.match(testComposeSource, /DEMO_USER_ONE_PASSWORD=.*randomBytes\(24\)/)
  assert.match(testComposeSource, /DEMO_USER_TWO_PASSWORD=.*randomBytes\(24\)/)
  assert.match(testComposeSource, /SESSION_SECRET=.*randomBytes\(48\)/)
})
