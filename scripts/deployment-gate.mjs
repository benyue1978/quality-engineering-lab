import { pathToFileURL } from 'node:url'

export function deploymentGatePassed({ event, ref, quick, compose, architecture, cloudDev, demo }) {
  if (quick !== 'success' || compose !== 'success' || architecture !== 'success') return false

  if (event === 'pull_request') {
    return cloudDev === 'success'
  }

  if (event === 'push' && ref === 'refs/heads/main') {
    return demo === 'success'
  }

  return event === 'workflow_dispatch'
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const results = {
    event: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    quick: process.env.QUICK_RESULT,
    compose: process.env.COMPOSE_RESULT,
    architecture: process.env.ARCHITECTURE_RESULT,
    cloudDev: process.env.CLOUD_DEV_RESULT,
    demo: process.env.DEMO_RESULT,
  }
  const passed = deploymentGatePassed(results)

  console.log(`Merge gate: ${passed ? 'passed' : 'failed'}`)
  for (const [name, result] of Object.entries(results)) {
    if (name !== 'event' && name !== 'ref') console.log(`- ${name}: ${result ?? 'not run'}`)
  }

  if (!passed) process.exitCode = 1
}
