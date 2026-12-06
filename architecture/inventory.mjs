export const requirementIds = [
  'ARCH-DEP-001',
  'ARCH-DEP-002',
  'ARCH-BUILD-001',
  'ARCH-ROUTE-001',
  'ARCH-USER-001'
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
  { id: 'composeCompanyApi', requirementId: 'ARCH-ROUTE-001', job: 'compose', path: 'testing/specs/companies-api.spec.ts', entryPoint: 'creates, reads, and isolates companies and contacts through the public API' },
  { id: 'composeCompanyBrowser', requirementId: 'ARCH-ROUTE-001', job: 'compose', path: 'testing/specs/companies.spec.ts', entryPoint: 'creates a company and contact then restores them after reload' },
  { id: 'databaseUserManagement', requirementId: 'ARCH-USER-001', job: 'compose', path: 'database/tests/user-management.test.mjs', entryPoint: 'app records have database-owned timestamps and runtime user writes exclude deletion' },
  { id: 'backendUserTransactions', requirementId: 'ARCH-USER-001', job: 'compose', path: 'backend/tests/users.postgres.integration.test.ts', entryPoint: 'PostgreSQL user management transactions' },
  { id: 'databaseLegacyAccountMigration', requirementId: 'ARCH-USER-001', job: 'compose', path: 'database/tests/authentication.test.mjs', entryPoint: 'administrative user migration preserves legacy users as ordinary users' },
  { id: 'emptyDatabaseInitialization', requirementId: 'ARCH-USER-001', job: 'compose', path: 'database/tests/initialization.test.mjs', entryPoint: 'concurrent migrations and repeat initialization keep the health marker readable and users empty' },
  { id: 'databaseFirstRunSetup', requirementId: 'ARCH-USER-001', job: 'compose', path: 'backend/tests/setup.postgres.integration.test.ts', entryPoint: 'creates one administrator for two concurrent setup requests and preserves the legacy user' },
  { id: 'setupApi', requirementId: 'ARCH-USER-001', job: 'compose', path: 'testing/specs/setup-api.spec.ts', entryPoint: 'creates exactly one first administrator across concurrent public requests' },
  { id: 'setupBrowser', requirementId: 'ARCH-USER-001', job: 'compose', path: 'testing/specs/setup-browser.spec.ts', entryPoint: 'creates the first administrator from the browser and closes setup' },
  { id: 'accountSetupDeploymentConfig', requirementId: 'ARCH-USER-001', job: 'quick', path: 'scripts/auth-deployment-config.test.mjs', entryPoint: 'keeps cloud deployment free of account initialization steps' },
  { id: 'composeAdminUsersApi', requirementId: 'ARCH-USER-001', job: 'compose', path: 'testing/specs/admin-users-api.spec.ts', entryPoint: 'enforces admin authorization and user lifecycle through the public API' },
  { id: 'composeAdminUsersBrowser', requirementId: 'ARCH-USER-001', job: 'compose', path: 'testing/specs/admin-users.spec.ts', entryPoint: 'manages user accounts from the same-origin admin UI' },
  { id: 'databaseCrmOwnership', requirementId: 'ARCH-USER-001', job: 'compose', path: 'database/tests/crm-records.test.mjs', entryPoint: 'company and contact rows enforce parent ownership and database constraints' },
  { id: 'composeCompanyOwnershipApi', requirementId: 'ARCH-USER-001', job: 'compose', path: 'testing/specs/companies-api.spec.ts', entryPoint: 'creates, reads, and isolates companies and contacts through the public API' },
  { id: 'backendPaginationCursorPrivacy', requirementId: 'ARCH-USER-001', job: 'quick', path: 'backend/tests/pagination.test.ts', entryPoint: 'hides boundary names and record IDs while retaining stable pagination data' },
  { id: 'composePaginationLogging', requirementId: 'ARCH-USER-001', job: 'compose', path: 'scripts/test-compose.sh', entryPoint: 'compose logs --no-color frontend backend' },
]
