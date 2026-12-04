# Iteration 1 Engineering Foundation

## Goal and scope

Build a runnable full-stack foundation around a single health page. A fresh clone supports local development, full Docker Compose, GitHub Actions, and deployments to Vercel and Railway. The page and the test suites have documented entry points. Validation produces reports and diagnostic artifacts. Issue Tracker workflows begin in a later iteration.

## Repository and runtime

The root pnpm workspace contains four packages.

| Workspace | Owns |
| --- | --- |
| `frontend/` | React, Vite, React Router, TypeScript, Vitest, React Testing Library, the Nginx image, and Vercel configuration |
| `backend/` | Fastify, TypeScript, the REST/OpenAPI contract, Vitest, the API image, and Railway configuration |
| `database/` | Drizzle schema, versioned SQL migrations, the reference seed, database integration checks, and the one-shot initialization image |
| `testing/` | Independent Playwright API and browser suites, runner image, and execution reports |

Keep `compose.yaml`, shared scripts, the lockfile, and GitHub Actions workflows at the repository root. The README documents prerequisites, required environment variables, local commands, report locations, and cloud bootstrap.

The browser opens `/health` and fetches `GET /api/health` from the same origin. Vite, Nginx, and Vercel forward the request to Fastify in their respective environments. The initial SQL migration creates a small health-check table and inserts one fixed marker row. The row is required in every environment, so it travels with the migration. The local reference seed can restore the same row idempotently. Running either initialization path again must retain exactly one marker row.

Fastify reads that row through Drizzle with a bounded database timeout. It returns HTTP 200 with a stable healthy status when the row is present and HTTP 503 with a generic unavailable status when the query fails, times out, or finds the row missing. The page shows loading, healthy, and unavailable states and handles network errors. Health replies use `Cache-Control: no-store` and expose only the public health contract. Internal errors belong in service logs.

In development, PostgreSQL runs in Docker while Vite and Fastify run as local processes. Compose runs PostgreSQL, followed by a one-shot `db-init` job that applies migrations and the local reference seed. The backend starts after initialization succeeds, and Nginx starts after the backend is healthy. A failed migration blocks both application services. The test runner starts on demand and accepts explicit `BASE_URL` and `API_URL` values.

## Test layers and execution environments

| Layer | First-iteration assertions | Local execution and CI |
| --- | --- | --- |
| Unit and component | Health result mapping and frontend loading, healthy, and failure states | Vitest runs directly, in the test runner container, and in GitHub Actions |
| Database integration | An empty PostgreSQL database migrates successfully, initialization can repeat, and exactly one readable marker remains | A disposable PostgreSQL instance in development or Compose, and Compose in Actions |
| HTTP API | The public status and response schema match the contract. An isolated unhealthy dependency produces HTTP 503. | Playwright API requests against the running application. The fault scenario uses a disposable local or CI environment. |
| Browser E2E | A real browser opens the health page and sees the result fetched through the frontend proxy | Playwright against Vite, Nginx, or the deployed Vercel URL |
| Cloud smoke | The deployed Railway API and Vercel page are healthy, and the page succeeds through the Vercel rewrite | The independent runner executes a tagged subset using cloud URLs. It exercises read-only checks. |

The root interface covers development startup, Compose startup and teardown, migrations, quick tests, integration checks, smoke, containerized tests, and local reproduction of CI. Local commands and Actions reuse workspace scripts. Cloud API and browser checks run from an external runner. Unit and database integration tests run before deployment, with database integration checks using disposable data.

## GitHub Actions and quality gates

| Trigger | Workflow sequence | Result |
| --- | --- | --- |
| Push to any branch | Run frontend and backend unit tests and frontend component tests for the pushed tip | Fast feedback on the branch |
| PR to `main` | Run quick tests, type checks and lint, build images, start the Compose stack, and run database, API, and browser checks | Only a successful Compose stage permits a cloud development deployment |
| PR Compose success | Deploy the tested revision to cloud development, then run the cloud API and browser checks | The required `Merge gate` check passes only after all PR stages succeed |
| Push to `main` after merge | Run quick checks and the full Compose suite on the actual merged SHA, deploy to the demo environment, and run cloud smoke | Migration failure blocks the backend deployment. A failed deployment or smoke check fails the release workflow. |

Configure GitHub to require a PR and the stable `Merge gate` check for `main`. Require the PR to be up to date with `main` before merging so a changed base is tested again. The gate evaluates every prerequisite and treats failure, cancellation, or a skipped required stage as a failed result. GitHub auto-merge can merge a ready PR after its requirements pass. Cloud deployment credentials are available only to trusted deployment jobs. Fork PRs can run credential-free checks and require a maintainer-controlled branch before the cloud gate can run.

## Cloud deployment

Cloud development and demo each have their own Vercel deployment target, Railway API, and Railway PostgreSQL database. GitHub Actions triggers both vendors explicitly. Disable platform Git-triggered deployments for these targets to keep deployment ordering under the workflow.

For a given revision, Actions first deploys the private Railway migration service. Its start command applies the repository migrations using the Railway private network, then exits. Actions waits for that deployment to succeed before deploying the Railway API. Migration failure stops the release. Actions waits for the intended backend deployment to be active, then deploys the Vercel frontend with its rewrite pointing to that environment's Railway API. Smoke uses the frontend deployment URL and confirms the backend deployment identity before testing. Actions records the tested SHA, deployment IDs, and URLs.

The shared cloud development environment serializes deployment, readiness polling, and tests as one job group. Later PR runs queue while the active verification finishes. The demo environment uses a separate serialized group and checks that a queued revision is still eligible for release before it deploys. Smoke failure after activation marks the release failed. Recovery in this iteration is a corrected redeploy or platform rollback, with database schema compatibility considered before rollback.

## Reporting

- GitHub PR Checks show `Merge gate`. Each workflow summary shows the tested SHA, environment, stage results, failure or blocking reason, report links, and deployment URLs where available.
- Vitest emits JUnit and separate coverage reports. Playwright emits JUnit, HTML, and Allure results for a single-run report. Keep coverage and execution results independently readable.
- Upload available reports, logs, and failure diagnostics even when a test fails. Compose failures include service status and relevant database initialization logs. Use a 14-day artifact retention period for the first iteration.
- Keep reports free of credentials. Keep traces and screenshots in Actions artifacts. Persistent Allure history and GitHub Pages publication are later work.

## Acceptance criteria

1. A fresh clone can follow the English README to start the dev environment and the complete Compose stack. Both serve the working health page.
2. A clean database migrates and initializes. Re-running initialization leaves one marker. A failed initialization prevents the Compose backend from starting. An already-running application exposes HTTP 503 and an unavailable page when its health query fails.
3. Frontend and backend quick tests, database integration, API, and browser tests run from documented local entry points. The container runner exercises the same layers in Compose. API and browser tests can target cloud URLs.
4. A GitHub branch push shows quick-test results. A PR demonstrates successful progression through Compose and cloud development, and a deliberately failed required check blocks the next stage and merge while retaining diagnostics.
5. A successful merge triggers the `main` workflow automatically. The workflow verifies the merged SHA, deploys it to the independent demo environment, and records passing cloud smoke and report links.

## Platform references

- [GitHub required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
- [GitHub Actions concurrency](https://docs.github.com/en/actions/concepts/workflows-and-actions/concurrency)
- [Vercel Git deployment configuration](https://vercel.com/docs/project-configuration/git-configuration)
- [Railway deployment lifecycle](https://docs.railway.com/deployments/reference)
- [Railway health checks](https://docs.railway.com/deployments/healthchecks)
