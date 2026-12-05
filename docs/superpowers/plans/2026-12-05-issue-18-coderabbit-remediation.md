# Issue #18 CodeRabbit remediation

## Scope and decisions

Address the pre-merge security, concurrency, test-isolation, and deployment findings from PR #22. Keep clean initialization empty and keep the existing `/setup` UI. On cloud-dev only, CI checks setup status immediately after the backend deploy and creates one random, disposable administrator only when required; it never logs, uploads, or persists the generated credentials. Demo remains manually initialized by the operator before public launch. No setup token, shared default password, or provider access-control change is introduced.

Affected requirement: `ARCH-USER-001`. The existing topology is unchanged. The Alloy model remains out of scope; account/session transitions are verified at HTTP and disposable PostgreSQL boundaries. Update the requirement and evidence registry to reflect the CI bootstrap and new transaction/session safety checks. Residual deployment risk accepted by the operator: the public setup endpoint is available between backend deployment and CI bootstrap; CI should perform the one-time setup as its first post-deploy action.

## Tasks (test first)

1. Add a route test for CSRF token rate limiting; make it fail, then implement the per-IP route limit. Track closed-setup Argon2 cost as a P2 follow-up.
2. Add PostgreSQL concurrency tests proving administrator promotions, demotions, deactivation, and reactivation cannot leave zero active administrators; make them fail, then serialize count-changing transitions with one transaction-scoped advisory lock.
3. Add a session-version regression test for login racing deactivation followed by reactivation; add an additive migration and reject sessions whose stored version differs from the account version.
4. Add a local mock-server test for the cloud-dev bootstrap script (required setup, already initialized, concurrent winner, and no credential output); implement the script and invoke it only for cloud-dev after Railway backend deployment.
5. Tag first-run and stateful administrator Playwright cases; exclude them from ordinary `test:system`, keeping their dedicated fresh-database, sequential Compose runs.
6. Fix `test:docker --with-unit` by building `@lab/database` in the test-runner container before backend coverage tests. Verify the exact command.
7. Document demo's manual first-admin step and the fail-closed rollback procedure for a pre-#18 backend after migration. Keep unrelated low-risk UX/docs findings as P2 GitHub issues.
8. Run focused tests after each red/green change, then lint, build, typecheck, architecture checks, PostgreSQL integration, `pnpm test:compose`, and `pnpm test:docker`; review the diff and inspect CI/CodeRabbit results for the pushed revision.

## Acceptance criteria

- CSRF issuance has a bounded per-IP rate and closed setup does no password hashing.
- Every operation that changes the active-admin count serializes and preserves at least one active admin.
- Any session issued before account deactivation remains invalid after reactivation.
- CI initializes only cloud-dev, only when setup is still required, without exposing generated credentials; demo remains operator-initialized.
- Normal system tests exclude destructive first-run/stateful-admin flows, which continue to run in isolated Compose suites.
- Docker test mode executes backend tests with built workspace dependencies.
- Fresh migrations preserve account emptiness; migration `0003` is not edited.
