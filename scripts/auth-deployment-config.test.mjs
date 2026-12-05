import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse } from 'yaml'

const [
  workflowSource, railwaySource, composeSource, devSource, upSource, testComposeSource,
  rootManifestSource, databaseManifestSource,
] = await Promise.all([
  readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'),
  readFile(new URL('../.railway/railway.ts', import.meta.url), 'utf8'),
  readFile(new URL('../compose.yaml', import.meta.url), 'utf8'),
  readFile(new URL('./dev.sh', import.meta.url), 'utf8'),
  readFile(new URL('./up.sh', import.meta.url), 'utf8'),
  readFile(new URL('./test-compose.sh', import.meta.url), 'utf8'),
  readFile(new URL('../package.json', import.meta.url), 'utf8'),
  readFile(new URL('../database/package.json', import.meta.url), 'utf8'),
])
const workflow = parse(workflowSource)
const compose = parse(composeSource)
const legacyCredentials = /\b(?:DEMO_USER_|ADMIN_BOOTSTRAP_)/
const setupCredentialNames = /\b(?:SETUP_API_ADMIN_|FIRST_ADMIN_)/
const setupCredentials = [
  'SETUP_API_ADMIN_EMAIL',
  'SETUP_API_ADMIN_PASSWORD',
  'FIRST_ADMIN_EMAIL',
  'FIRST_ADMIN_PASSWORD',
]

function deploymentSteps() {
  return workflow.jobs.deploy.steps
}

function environmentEntries({ environment = {} }) {
  return Array.isArray(environment)
    ? environment.map((entry) => entry.split(/=(.*)/s, 2))
    : Object.entries(environment)
}

function matchingEnvironmentNames(config, pattern) {
  return environmentEntries(config)
    .filter((entry) => entry.some((part) => pattern.test(part)))
    .map(([name]) => name)
}

test('starts database initialization and the backend without account credentials', () => {
  for (const service of ['db-init', 'backend']) {
    const config = compose.services[service]
    assert.deepEqual(matchingEnvironmentNames(config, legacyCredentials), [], service)
    assert.deepEqual(matchingEnvironmentNames(config, setupCredentialNames), [], service)
  }
})

test('keeps legacy account credentials out of the test runner', () => {
  assert.deepEqual(matchingEnvironmentNames(compose.services['test-runner'], legacyCredentials), [])
})

test('passes first-run administrator test credentials exclusively to the test runner', () => {
  for (const [service, config] of Object.entries(compose.services)) {
    if (service === 'test-runner') continue
    assert.deepEqual(matchingEnvironmentNames(config, setupCredentialNames), [], service)
  }

  const runner = compose.services['test-runner']
  assert.deepEqual(matchingEnvironmentNames(runner, setupCredentialNames).sort(), [...setupCredentials].sort())
  const runnerEntries = new Map(environmentEntries(runner))
  for (const name of setupCredentials) {
    const value = runnerEntries.get(name)
    const reference = new RegExp(String.raw`^\$(?:${name}|\{${name}(?::?-|:?\?[^}]*)?\})$`)
    assert.ok(value == null || reference.test(value), `test-runner must receive ${name} from the environment`)
  }
})

test('suppresses Playwright fallback snapshots in Compose reports', () => {
  assert.equal(compose.services['test-runner'].environment.PLAYWRIGHT_NO_COPY_PROMPT, '1')
})

test('runs only migrations in the one-shot Railway migration service', () => {
  const migrationService = railwaySource.match(/service\("database-migrations", \{([\s\S]*?)^\s*\}\);/m)?.[1]
  assert.ok(migrationService, 'Railway database-migrations service is missing')
  assert.match(migrationService, /deploy:\s*\{ restartPolicyType:\s*"NEVER" \}/)
  const startCommand = migrationService.match(/^\s*start:\s*"([^"]*)"\s*,\s*$/m)?.[1]
  assert.equal(startCommand, 'node /app/database/src/migrate.ts')
})

test('excludes environment-backed account provisioning and credentials from the CI workflow', () => {
  const references = workflowSource
    .match(/(?:DEMO_USER_|ADMIN_BOOTSTRAP_|SETUP_API_ADMIN_|FIRST_ADMIN_)\w*|provision-demo-users|provision:users|bootstrap:admin|bootstrap-admin\.ts/g)
  assert.deepEqual([...new Set(references)], [])
})

test('bootstraps only cloud-dev immediately after its backend deployment', () => {
  const steps = deploymentSteps()
  const matchingSteps = steps.filter((step) => step.name === 'Initialize cloud-dev test administrator when needed')
  assert.equal(matchingSteps.length, 1)
  const [step] = matchingSteps
  assert.equal(step.if, "env.DEPLOYMENT_ENVIRONMENT == 'cloud-dev'")
  assert.equal(step.run, 'node scripts/bootstrap-cloud-dev-admin.mjs')
  assert.deepEqual(step.env, { API_URL: '${{ env.RAILWAY_API_ORIGIN }}' })
  assert.ok(steps.indexOf(step) > steps.findIndex((item) => item.name === 'Deploy Railway migration service and backend'))
  assert.ok(steps.indexOf(step) < steps.findIndex((item) => item.name === 'Deploy Vercel frontend'))
})

test('requires each cloud deployment step to use the default success condition and propagate failures', () => {
  const steps = deploymentSteps()
  for (const name of [
    'Validate deployment environment',
    'Verify Vercel token and project access',
    'Sync authentication variables to Railway',
    'Deploy Railway migration service and backend',
    'Deploy Vercel frontend',
    'Run read-only cloud smoke tests',
  ]) {
    const matchingSteps = steps.filter((step) => step.name === name)
    assert.equal(matchingSteps.length, 1, `expected exactly one step named "${name}"`)
    const [step] = matchingSteps
    assert.equal(step.if, undefined, `"${name}" must use the default success condition`)
    assert.equal(step['continue-on-error'] ?? false, false, `"${name}" must propagate failures`)
  }
})

test('validates the cloud session secret before syncing it to the backend', () => {
  const steps = deploymentSteps()
  const validationIndex = steps.findIndex(({ name }) => name === 'Validate deployment environment')
  const syncIndex = steps.findIndex(({ name }) => name === 'Sync authentication variables to Railway')

  assert.ok(validationIndex >= 0)
  assert.ok(syncIndex > validationIndex)
  const validationStep = steps[validationIndex]
  assert.equal(validationStep.env.SESSION_SECRET, '${{ secrets.SESSION_SECRET }}')

  const commands = validationStep.run.split('\n').map((line) => line.trim()).join('\n')
  const requiredVariables = commands.match(/^for name in ([^;\n]+); do\n([\s\S]*?)^done$/m)
  assert.ok(requiredVariables, 'deployment validation must check required variables')
  assert.ok(requiredVariables[1].split(/\s+/).includes('SESSION_SECRET'))
  assert.match(requiredVariables[2], /^if \[\[ -z "\$\{!name\}" \]\]; then\necho "::error::Missing \$name[^"\n]*"\nexit 1\nfi$/m)
  assert.match(commands, /^if \(\(\s*\$\{#SESSION_SECRET\}\s*<\s*32\s*\)\); then\necho '::error::SESSION_SECRET must contain at least 32 characters\.'\nexit 1\nfi$/m)
})

test('syncs backend runtime settings through stdin before deployment', () => {
  const steps = deploymentSteps()
  const syncIndex = steps.findIndex(({ name }) => name === 'Sync authentication variables to Railway')
  const railwayIndex = steps.findIndex(({ name }) => name === 'Deploy Railway migration service and backend')
  const syncStep = steps[syncIndex]

  assert.ok(syncIndex > 0)
  assert.ok(railwayIndex > syncIndex)
  assert.match(syncStep.run, /^set -euo pipefail$/m)
  const failureBranch = syncStep.run.match(
    /^[ \t]*if ! printf '%s' "\$value" \| railway variable set "\$name" --stdin \\\n[\s\S]*?^[ \t]*--skip-deploys > \/dev\/null; then\n([\s\S]*?)^[ \t]*fi$/m,
  )
  assert.ok(failureBranch, 'Railway variable sync must handle CLI failures')
  assert.deepEqual(failureBranch[1].trim().split('\n').map((line) => line.trim()), [
    'echo "::error::Could not sync Railway variable $name."',
    'return 1',
  ])
  assert.match(syncStep.run, /^set_railway_variable SESSION_SECRET "\$SESSION_SECRET" "\$RAILWAY_SERVICE_ID"$/m)
  assert.match(syncStep.run, /^set_railway_variable TRUST_PROXY true "\$RAILWAY_SERVICE_ID"$/m)
  assert.doesNotMatch(syncStep.run, /echo .*\$value|echo .*\$SESSION_SECRET|railway variable set[^\n]*=/)
  assert.equal(syncStep.env.SESSION_SECRET, '${{ secrets.SESSION_SECRET }}')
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
  assert.equal(steps[smokeIndex].env.SESSION_SECRET, undefined)
})

test('requires a runtime session secret and generates local-only ephemeral secrets', () => {
  assert.equal(compose.services.backend.environment.SESSION_SECRET, '${SESSION_SECRET:-}')
  assert.match(devSource, /SESSION_SECRET=.*randomBytes\(48\)/)
  assert.match(upSource, /SESSION_SECRET=.*randomBytes\(48\)/)
  assert.match(testComposeSource, /SESSION_SECRET=.*randomBytes\(48\)/)
})

test('limits database initialization to migrations and reference data', () => {
  const { scripts } = JSON.parse(databaseManifestSource)
  assert.equal(scripts.init, 'pnpm migrate && pnpm seed:reference')
})

test('keeps demo provisioning opt-in and removes the first-admin CLI', () => {
  const { scripts: rootScripts } = JSON.parse(rootManifestSource)
  const { scripts: databaseScripts } = JSON.parse(databaseManifestSource)
  assert.equal(rootScripts['db:provision:users'], 'pnpm --filter @lab/database provision:users')
  assert.equal(databaseScripts['provision:users'], 'node src/provision-demo-users.ts')
  const scriptNames = [...Object.keys(rootScripts), ...Object.keys(databaseScripts)]
  assert.deepEqual(scriptNames.filter((name) => /(^|:)bootstrap:admin$/.test(name)), [])
})

test('starts Compose tests without running account provisioning commands', () => {
  const commands = testComposeSource.match(/\b(?:provision:users|bootstrap:admin|provision-demo-users\.ts|bootstrap-admin\.ts)\b/g)
  assert.deepEqual([...new Set(commands)], [])
})

test('runs first-run suites against separately verified empty Compose databases', () => {
  const postgresTestIndex = testComposeSource.indexOf('compose up -d --wait --wait-timeout 120 postgres-test')
  const unitReportIndex = testComposeSource.indexOf('pnpm test:report')
  const apiProjectIndex = testComposeSource.indexOf('setup_api_project="$project-setup-api"')
  const apiStartIndex = testComposeSource.indexOf('setup_api_compose up -d --wait --wait-timeout 120 frontend')
  const apiEmptyIndex = testComposeSource.indexOf('assert_empty_users "$setup_api_project"')
  const apiTestIndex = testComposeSource.indexOf('playwright test specs/setup-api.spec.ts')
  const browserStartIndex = testComposeSource.indexOf('\ncompose up -d --wait --wait-timeout 120 frontend')
  const browserEmptyIndex = testComposeSource.indexOf('assert_empty_users "$project"')
  const browserTestIndex = testComposeSource.indexOf('playwright test specs/setup-browser.spec.ts')
  const apiCleanupIndex = testComposeSource.indexOf('setup_api_compose down --volumes --remove-orphans', apiTestIndex)

  assert.ok(postgresTestIndex >= 0 && unitReportIndex > postgresTestIndex)
  assert.ok(apiProjectIndex >= 0 && apiStartIndex > apiProjectIndex)
  assert.ok(apiEmptyIndex > apiStartIndex && apiTestIndex > apiEmptyIndex && apiCleanupIndex > apiTestIndex)
  assert.ok(browserStartIndex > apiCleanupIndex && browserEmptyIndex > browserStartIndex && browserTestIndex > browserEmptyIndex)
})

test('isolates login-heavy system suites across backend rate-limit windows', () => {
  const systemStart = testComposeSource.indexOf('TEST_REPORT_ROOT="../$report_dir/system"')
  const systemEnd = testComposeSource.indexOf('|| system_status=$?', systemStart)
  const systemRun = testComposeSource.slice(systemStart, systemEnd)
  assert.ok(systemStart >= 0 && systemEnd > systemStart, 'the general system suite is present')
  assert.match(systemRun, /--grep-invert '[^']*enforces admin authorization and user lifecycle[^']*'/)
  assert.match(systemRun, /--grep-invert '[^']*manages user accounts from the same-origin admin UI[^']*'/)

  const apiTest = testComposeSource.indexOf("--grep 'enforces admin authorization and user lifecycle through the public API'")
  const apiRestart = testComposeSource.lastIndexOf('compose restart backend', apiTest)
  const apiEnd = testComposeSource.indexOf('|| system_status=$?', apiTest)
  const browserTest = testComposeSource.indexOf("--grep 'manages user accounts from the same-origin admin UI'")
  const browserRestart = testComposeSource.lastIndexOf('compose restart backend', browserTest)
  assert.ok(apiRestart >= 0 && apiRestart < apiTest && apiEnd > apiTest)
  assert.ok(browserRestart > apiEnd && browserRestart < browserTest)
})
