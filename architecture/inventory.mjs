export const requirementIds = [
  'ARCH-DEP-001',
  'ARCH-DEP-002',
  'ARCH-BUILD-001',
  'ARCH-ROUTE-001'
]

export const formalRequirements = {
  legalTopology: ['ARCH-DEP-001', 'ARCH-ROUTE-001'],
  legalWorkspaceBoundary: ['ARCH-DEP-001'],
  forbiddenWorkspaceEdge: ['ARCH-DEP-001'],
  observedWitness: ['ARCH-DEP-001'],
  observedBoundary: ['ARCH-DEP-001'],
  legalWorkspaceAcyclic: ['ARCH-DEP-002'],
  workspaceCycle: ['ARCH-DEP-002'],
  observedAcyclic: ['ARCH-DEP-002'],
  legalRuntimePaths: ['ARCH-ROUTE-001'],
  forbiddenRuntimePath: ['ARCH-ROUTE-001'],
}

export const externalChecks = [
  { id: 'isolatedDatabaseBuild', requirementId: 'ARCH-BUILD-001', job: 'compose', path: 'scripts/test-compose.sh', entryPoint: '--target build-check' },
  { id: 'composeImageBuilds', requirementId: 'ARCH-BUILD-001', job: 'compose', path: 'scripts/test-compose.sh', entryPoint: 'compose build db-init backend frontend test-runner' },
  { id: 'vercelRewrite', requirementId: 'ARCH-ROUTE-001', job: 'quick', path: 'scripts/vercel-config.test.mjs', entryPoint: 'builds Vercel API routing and SPA deep-link rewrites' },
  { id: 'composeBrowserHealth', requirementId: 'ARCH-ROUTE-001', job: 'compose', path: 'testing/specs/health.spec.ts', entryPoint: 'the health page uses the same-origin API' },
  { id: 'cloudBrowserHealth', requirementId: 'ARCH-ROUTE-001', job: 'deploy', path: 'testing/specs/health.spec.ts', entryPoint: 'the health page uses the same-origin API' },
  { id: 'composeApiHealth', requirementId: 'ARCH-ROUTE-001', job: 'compose', path: 'testing/specs/health.spec.ts', entryPoint: 'direct API reports database readiness' },
  { id: 'cloudApiHealth', requirementId: 'ARCH-ROUTE-001', job: 'deploy', path: 'testing/specs/health.spec.ts', entryPoint: 'direct API reports database readiness' },
  { id: 'composeAuthApi', requirementId: 'ARCH-ROUTE-001', job: 'compose', path: 'testing/specs/auth-api.spec.ts', entryPoint: 'exercises the public auth API with login, current user, refresh, and logout' },
  { id: 'composeBrowserAuth', requirementId: 'ARCH-ROUTE-001', job: 'compose', path: 'testing/specs/auth.spec.ts', entryPoint: 'signs in through the same-origin API and restores the session after reload' },
]
