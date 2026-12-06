# AGENTS.md

## Project context

Quality Engineering Lab is a full-stack reference project for demonstrating quality engineering, automated testing, and continuous delivery.

- Read [ARCHITECTURE.md](ARCHITECTURE.md) for repository-wide architecture and technical decisions.
- Consult the relevant specifications under `docs/` for task-specific requirements and acceptance criteria.
- Use README files, package scripts, and executable configuration to understand the current implementation and supported commands.

Do not assume that the latest specification applies to every task. Surface material conflicts between requirements, documented decisions, and implementation.

Write repository documentation, GitHub issues, and PR descriptions in English. Chat may be in English or Chinese.

## Repository structure

| Path | Responsibility |
| --- | --- |
| `frontend/` | User interface, frontend tests, hosting, and proxy configuration. |
| `backend/` | Business logic, runtime data access, HTTP API, OpenAPI, backend tests, and backend deployment configuration. |
| `database/` | PostgreSQL schema, migrations, reference data, initialization, and database integration tests. |
| `testing/` | Independent Playwright API, browser, and smoke tests, including fixtures, runner configuration, and reports. |
| Repository root | pnpm workspace, shared commands, Docker Compose orchestration, and repository-wide GitHub Actions workflows. |

Keep component-specific code, tests, scripts, and configuration in the owning workspace. Root commands orchestrate workspace commands.

The frontend accesses application data through the backend API. Independent system tests exercise public interfaces rather than importing application internals.

## Development guidelines

- Keep changes within the requested scope and acceptance criteria.
- Follow existing code conventions, TypeScript settings, linting rules, and architectural patterns.
- Prefer simple solutions. Avoid speculative abstractions, unnecessary dependencies, and unrelated refactoring.
- Preserve documented architectural decisions unless the task requires changing them.
- Keep affected implementation, contracts, tests, configuration, and documentation aligned.
- Preserve unrelated changes in the working tree.

## Architecture changes

Follow the [architecture verification guide](docs/architecture/verification.md) before adding architecture or changing an architectural decision.

- During design, record affected requirement IDs, assumptions, risks, and verification obligations across all applicable layers. Define fitness functions and their acceptance criteria before implementation.
- Update and run applicable formal specifications before implementation. Resolve unexpected counterexamples and document accepted limitations, omitted layers, and deferrals.
- Add executable fitness and implementation-conformance checks as early as feasible, preferably before the corresponding production change. Review requirement, model, and test changes together, and rerun affected checks before merge.

## Work tracking

- Use a GitHub issue for work that needs independent planning or acceptance. Record the problem, scope, and acceptance criteria. Track related implementation, tests, and documentation under that issue.
- Link the issue from the PR and summarize verification against its acceptance criteria. Small documentation or comment fixes can go directly through a PR.
- Keep setup and usage instructions in `README.md`, durable technical decisions in `ARCHITECTURE.md`, and substantial designs or implementation plans in `docs/superpowers/specs/` or `docs/superpowers/plans/`. Link relevant documents from the issue or PR.

## Commands and verification

Use pnpm for workspace dependency management and Docker Compose for local stack orchestration.

Refer to the root `README.md`, `package.json`, and workspace scripts for supported commands. Do not assume that commands described in design documents have already been implemented.

Keep local and CI validation paths consistent by reusing repository commands.

Select verification according to the scope and risk of the change:

| Change | Verification |
| --- | --- |
| Frontend behavior | Relevant Vitest and React Testing Library tests. |
| Backend logic | Relevant backend Vitest tests. |
| HTTP API contract | OpenAPI updates, backend tests, and independent API tests. |
| Database schema or initialization | Database integration tests against disposable PostgreSQL, including clean initialization and repeat execution. |
| Cross-service behavior or API routing | Relevant Playwright API and browser tests against the running stack through the affected real routing path. |
| Container, CI, or deployment configuration | Affected build, integration, and environment-specific checks. |

Start with targeted checks. Run relevant lint, type-check, build, and test commands, expanding verification when changes affect shared contracts, service boundaries, or deployment behavior.

## Testing principles

Testing and delivery infrastructure are first-class project deliverables.

- Add or update tests for changed behavior and regression fixes.
- After completing each task, summarize the tests added or changed and report the actual results for all relevant checks, including failures and checks not run.
- Keep tests deterministic, isolated, and repeatable.
- Keep implementation-level tests in the owning workspace and cross-service black-box tests in `testing/`.
- Use `BASE_URL` and `API_URL` to target running environments with the independent Playwright runner.
- Never weaken assertions, disable tests, or bypass failures merely to obtain passing results.

## Database and environment safety

- Apply persistent schema changes through checked-in, versioned migrations.
- Do not rewrite migrations already released or applied to shared persistent environments.
- Keep application startup free of schema changes.
- Keep reference data initialization idempotent.
- Complete required migrations before activating dependent application revisions.
- Restrict destructive test operations, database resets, and failure injection to verified disposable environments.
- Keep cloud smoke tests read-only.
- Use approved environment variables and secret management mechanisms. Do not expose secrets or sensitive data in source control, logs, fixtures, or reports.

## Continuous delivery

Preserve the quality gates and deployment constraints defined in the architecture and applicable specifications.

- Preserve same-origin `/api` routing across supported environments.
- Required quality gates must fail closed. Failed, canceled, or unexpectedly skipped required checks must not produce a successful gate.
- Do not bypass required checks or weaken branch protection merely to make CI pass.
- Preserve available test reports and diagnostic artifacts on failure.
- Keep verification results traceable to the tested revision and environment.
- Verify remote workflows and deployments using actual execution results, not local assumptions.

## Pull request review and merge workflow

- Do not merge a pull request while a requested review or required status check is still pending. Wait for every requested reviewer response and automated review/check result before deciding whether to merge.
- When a pull request changes the user interface, layout, or visual styling, include screenshots of the affected routes and states in the pull request description. Show desktop and mobile views where responsive behavior is affected. Embed the images or use links accessible from the pull request; local-only file paths are not sufficient. Label each screenshot with its route and viewport, and use sanitized data.
- Assess each review finding after all results arrive. If it requires a change, implement the fix promptly, update relevant tests and documentation, refresh affected UI screenshots, and push the update to the same pull request. Then wait for the new review results and required checks before proceeding.
- If no change is needed, explain the reason and confirm with the reviewer that they agree before treating the finding as resolved. Do not silently dismiss or resolve an unconfirmed finding.
- Merge only after all requested reviews are complete, required checks pass, and every finding is either fixed or confirmed as needing no change. Follow the repository's established merge method.

## Git and completion

Do not discard unrelated working-tree changes or perform destructive Git operations.

For every new task, fetch the latest `origin/main` and create a fresh task branch from it. Do not continue from a previous task's branch.

Commit, push, merge, or deploy only when authorized by the task or the established workflow.

Before completing an implementation task, review the diff and run the relevant verification.

Report the changes, actual verification results, and any failures, blocked or unexecuted checks, and material deviations. Keep the report proportionate to the task.

Never claim successful verification without evidence.
