# CI/CD Overview

This document describes the current GitHub Actions implementation for Quality Engineering Lab. The workflows are the source of truth for execution details; this page summarizes their triggers, gates, cloud targets, required GitHub configuration, and the issues found during the first verified rollout.

## Delivery model

GitHub Actions orchestrates repeatable workspace commands and deploys the cloud application through the Railway and Vercel CLIs. Railway hosts the backend and PostgreSQL; Vercel hosts the static Vite frontend. The browser uses same-origin `/api` requests: Vercel forwards those requests to the configured Railway API origin.

The deployment workflow targets explicit Railway project, environment, and service IDs from GitHub Environment variables. It does not select a Railway environment by display name or automatically discover newly duplicated environments.

## Workflow triggers and gates

| Event | Workflow stages | Cloud target |
| --- | --- | --- |
| Push to a non-`main` branch | Quick tests | None |
| Pull request targeting `main` | Architecture verification and Quick tests → Compose integration → deploy and smoke → Merge gate | `cloud-dev`; Vercel Preview |
| Push to `main` | Architecture verification and Quick tests → Compose integration → deploy and smoke → Merge gate | `demo`; Vercel Production |
| Manual `workflow_dispatch` | Architecture verification and Quick tests → Compose integration → Merge gate | No deployment |

`quick.yml` is called by the main CI workflow and also runs on non-`main` branch pushes. The main CI workflow runs for pull requests to `main`, pushes to `main`, and manual dispatches.

The `Merge gate` runs even when a prerequisite fails or is skipped. It passes only when the applicable stages report `success`.

- Pull request: Architecture verification, Quick tests, Compose integration, and the `cloud-dev` deployment plus smoke checks.
- Push to `main`: Architecture verification, Quick tests, Compose integration, and the `demo` deployment plus smoke checks.
- Manual dispatch: Architecture verification, Quick tests, and Compose integration. The deployment stage is skipped.

The `main` branch currently requires a pull request and the `Merge gate` status check. The required check is strict, so the PR must be current with `main`; enforcement includes administrators. No approving review count is currently required. Force pushes and branch deletion are disabled.

## What each stage does

### Quick tests

The reusable quick workflow installs the locked pnpm workspace dependencies, runs deployment-configuration unit tests, and runs unit and component tests with reports. It uploads the unit results even when a test step fails.

### Architecture verification

The independent job runs alongside Quick tests with read-only repository access. It runs the pinned container form of `pnpm test:architecture` and records the SHA actually checked out. The job publishes JUnit, available Alloy witnesses and counterexamples, dependency evidence, and diagnostics as the `architecture-results` artifact for 14 days. See the [architecture verification guide](architecture/verification.md).

| Architecture verification result | Applicable deployment | Merge gate |
| --- | --- | --- |
| `success` | Eligible when Quick tests and Compose succeed | Requires the other applicable stages to succeed |
| Failed, canceled, skipped, or missing | Blocked | Unsuccessful |

### Compose integration

After quick tests pass, the workflow runs:

1. `pnpm lint`
2. `pnpm build`
3. `pnpm typecheck`
4. `pnpm test:compose`

The Compose suite first compiles the database workspace in isolation, then validates the disposable local stack and its database, API, and browser paths. Compose logs, service state, and available reports are uploaded for diagnosis on both success and failure.

### Cloud deployment and smoke checks

The deployment job requires Architecture verification, Quick tests, and Compose integration to succeed and runs inside a GitHub Environment. It uses a per-environment concurrency group and does not cancel an active deployment. Before deploying, it validates the environment configuration and checks Vercel project access. For `demo`, it also refuses to deploy an older queued revision if `main` has advanced.

The job then:

1. Syncs backend runtime settings to the selected Railway environment using `railway variable set --stdin`; secret values are read from standard input and CLI output is suppressed.
2. Deploys the private Railway migration service with `railway up --ci`.
3. Waits for its start command to apply checked-in migrations and exit successfully, then deploys the backend. The migration service does not create application accounts.
4. Polls each Railway deployment until it reports `SUCCESS`; failed, crashed, removed, or timed-out deployments stop the pipeline.
5. Deploys the Vercel frontend. Pull requests receive a Preview deployment; a push to `main` uses `--prod`.
6. Runs read-only Playwright smoke tests against the Vercel deployment and Railway API.

`.railway/railway.ts` configures the backend health check and image, plus the private migration service, its database-only image, its one-shot start command, and a `NEVER` restart policy. The Vercel configuration builds `frontend/dist`, rewrites `/api/:path*` to the Railway origin, and then falls back to `index.html` for client-side SPA routes.

The cloud smoke suite checks that the backend health endpoint returns a healthy response and that the Vercel `/health` page successfully uses same-origin `/api/health`. It does not mutate application data. The Playwright runner receives `BASE_URL` and `API_URL`; for protected Vercel deployments it also sends the automation-bypass headers and cookie-setting header.

The deployment and smoke job writes a summary with the revision, selected environment, Railway deployment ID, Vercel URL, stage outcomes, and artifact link. Unit, Compose, and cloud-smoke artifacts are retained for 14 days. Failure screenshots, traces, and reports remain available for diagnosis.

### First-run administrator setup

Fresh databases have no application accounts. Local users can open `/setup` and create the first administrator without account environment variables. Cloud deployment and smoke-test automation do not create accounts. After deploying `cloud-dev`, an operator can create its administrator through `/setup` when needed; after deploying `demo`, the operator must create the formal administrator through `/setup` before opening the environment to its intended users. Setup closes once any administrator row exists. Existing users survive upgrades as ordinary users and can be promoted after the new administrator signs in. Application startup and migrations never create accounts. Cloud smoke tests remain read-only.

### Rollback after account schema migrations

Migrations are forward-only and run before the backend deployment. Do not roll back to a backend build from before Issue #18 after the migrated database has active accounts: that build does not enforce the deactivation state or account authentication version. If an emergency rollback is required, take the application's authentication routes offline before activating an incompatible backend, then restore a backend that supports the current schema before re-enabling authentication. Do not roll back or edit an applied migration.

For a Compose rollback to a release before encrypted pagination cursors, keep the query-safe Nginx frontend/proxy configuration in service while reverting the backend. If the proxy configuration must also be rolled back, keep API traffic offline until equivalent query-free access logging and suppressed API error logging are restored and verified; the older backend issues readable cursors that could otherwise appear in new upstream-failure logs. Restart pagination from the first page after the rollback, and do not use a successful health check as the only release-compatibility check.

## GitHub Environment configuration

Create both GitHub Environments and give each the following variables and secrets. The workflow syncs them to the exact Railway services selected for that environment before deployment. It reads values through GitHub Actions environment variables, sends Railway variable values through standard input, suppresses CLI output, and writes only variable names to the Actions summary.

| GitHub Environment | Used for | Behavior |
| --- | --- | --- |
| `cloud-dev` | Pull requests targeting `main` | Deploys the configured Railway service and a Vercel Preview, then runs smoke tests |
| `demo` | Pushes to `main` | Deploys the configured Railway service and Vercel Production, then runs smoke tests |

Required variables in each environment:

- `RAILWAY_PROJECT_ID`
- `RAILWAY_ENVIRONMENT_ID`
- `RAILWAY_MIGRATION_SERVICE_ID` (dedicated private migration service managed by `.railway/railway.ts`, with no public domain)
- `RAILWAY_SERVICE_ID`
- `RAILWAY_API_ORIGIN`
- `VERCEL_PROJECT_ID`
- `VERCEL_SCOPE`

Required secrets in each environment:

- `RAILWAY_TOKEN`
- `VERCEL_TOKEN`
- `VERCEL_AUTOMATION_BYPASS_SECRET`
- `SESSION_SECRET` (at least 32 characters, independently generated for each environment)

Use the intended Railway IDs for each environment. `RAILWAY_API_ORIGIN` must be the HTTPS origin for the same backend service selected by those IDs. The Vercel automation-bypass secret belongs to the Vercel project and is copied into both GitHub Environments because either may run the protected-deployment smoke tests.

The workflow sets `SESSION_SECRET` and `TRUST_PROXY=true` on the backend service. Keep `SESSION_SECRET` stable within an environment and distinct between `cloud-dev` and `demo`; rotating it invalidates existing sessions. Do not enable login or other mutating authentication checks in the cloud smoke suite. The optional `pnpm db:provision:users` command remains for explicit local automation and disposable tests; startup and cloud deployment never invoke it.

The CI workflow grants its GitHub token `contents: read` and `deployments: write`. Railway and Vercel API access comes from the environment secrets above, not from the GitHub token.

## Local reproduction

Install the locked dependencies and run the same core checks locally:

```sh
pnpm install --frozen-lockfile
pnpm test:deployment-config
pnpm test:architecture
pnpm test:report
pnpm lint
pnpm build
pnpm typecheck
pnpm test:compose
```

`pnpm run ci` runs architecture verification, reports, lint, build, typecheck, and Compose integration. Run `pnpm test:deployment-config` separately because that check is also part of the Quick tests workflow but is not included by `pnpm run ci`.

To run the cloud smoke suite manually, provide `BASE_URL`, `API_URL`, and `TEST_ENVIRONMENT`. If the Vercel deployment is protected, provide `VERCEL_AUTOMATION_BYPASS_SECRET` through a secure local environment; never place its value in a command transcript or report.

## Issues found during the first verified rollout

### Vercel project token failed the CLI preflight

The project-scoped token returned `User not found (404)` during `vercel project inspect`, even though it had project access. Replacing it with a user-scoped Vercel token allowed the CLI preflight and deployment to proceed in this setup. Keep the token in GitHub Environment secrets and do not print it.

### Vercel deploy output was JSON, not a bare URL

The tested Vercel CLI invocation returned a JSON object in captured standard output, with the deployment URL under `deployment.url`. The original workflow treated all output as a URL and failed with `Invalid URL` after Vercel had created the Preview. The workflow now accepts both a bare URL and the JSON response form.

### Vercel Deployment Protection blocked browser smoke tests

The Preview initially redirected the browser to Vercel's login page. Deployment creation and the direct Railway health request had succeeded, but the browser could not reach the same-origin endpoint. The project’s Protection Bypass for Automation secret is now sent as `x-vercel-protection-bypass`, with `x-vercel-set-bypass-cookie: true` for subsequent browser requests. Vercel documents this method for automated tests in [Protection Bypass for Automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation).

### Vite SPA deep link returned Vercel 404

After bypassing Deployment Protection, a direct request to `/health` reached Vercel but returned `404 NOT_FOUND`. The app uses client-side React Router routes, so the Vercel config now sends non-API paths to `index.html`. The `/api/:path*` proxy remains first so it continues to reach Railway. This matches Vercel's [Vite SPA deep-link guidance](https://vercel.com/docs/frameworks/frontend/vite).

### Duplicated Railway environment appeared offline

Railway displayed the backend service as offline after an environment was duplicated. A duplicate environment is not automatically selected by this workflow: GitHub deploys the exact `RAILWAY_PROJECT_ID`, `RAILWAY_ENVIRONMENT_ID`, and `RAILWAY_SERVICE_ID` configured for the selected GitHub Environment. Confirm those IDs and `RAILWAY_API_ORIGIN` match the intended duplicate, then verify that its backend deployment reaches `SUCCESS` and `/api/health` is healthy. The latest successful run verified the configured `cloud-dev` target; a separate duplicate with different IDs has not been independently verified.

## Latest verification snapshot

On 4 December 2026, commit `46d5affa` passed the Quick tests, Compose integration, Railway and Vercel cloud deployment, both read-only smoke checks, and the `Merge gate` in [GitHub Actions run 47330243956](https://github.com/benyue1978/quality-engineering-lab/actions/runs/47330243956). The corresponding [PR #12](https://github.com/benyue1978/quality-engineering-lab/pull/12) remains open and mergeable. The `demo` production deployment has not run; it is triggered by a successful push to `main` after the PR is merged.
