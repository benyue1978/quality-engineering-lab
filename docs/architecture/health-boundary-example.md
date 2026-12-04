# Health schema boundary walkthrough

This example replays a proposed health schema import change for `ARCH-DEP-001` in a disposable workspace fixture. The fixture begins with a backend import into database internals. The proposal replaces it with the database package’s public `@lab/database` entry point. The live health workflow already uses that entry point.

## Before implementing the fixture

The health query, schema, OpenAPI response, and API routing are unchanged. The backend can use the database workspace. Backend source must use its public entry point, and the Playwright workspace uses public HTTP interfaces. The closed Alloy model describes workspace dependencies and application request paths. File-level checks are needed to tell two import specifiers with the same workspace projection apart.

| Layer | Owner | Planned evidence and expected result |
| --- | --- | --- |
| Design and model | Architecture verification | The legal workspace and runtime topology has a witness. Boundary, cycle, and runtime checks find no legal-baseline violation. The prohibited frontend edge, workspace cycle, and browser database bypass produce their own counterexamples. Existing delivery checks exercise migration and startup order. |
| Source and module dependencies | Architecture verification | A backend deep import projects to the legal edge and still fails the public entry-point check with `ARCH-DEP-001`. The public import passes, and a frontend import fails with its own `ARCH-DEP-001` source evidence. A missing registry mapping fails before the suite executes. |
| API and data contracts | Backend and database | Existing health checks cover the unchanged contracts. |
| Component and integration boundaries | Independent Playwright | Compose health tests witness the browser’s same-origin API path and backend database readiness against disposable services. |
| Infrastructure and deployment | Delivery | The Compose job independently builds the affected workspaces. The architecture job publishes revision-linked output and participates in the Merge gate. |
| Runtime quality attributes | Service owners | Retain existing readiness and smoke evidence. The example introduces no new performance or availability target. Observed health requests cover only the exercised database access paths. |

## Design verification before the fixture change

The standalone model run completed with exit 0 at worktree base `d94c253736851800ad605e57e5d84c10bbfe0104`. The candidate model SHA-256 was `dcf3be97e09d2b0df6a7d1b9beab8120642f1d20ac97f4972be4ffd9cfd681f5`. It used Alloy 6.2.0, Java 21.0.8, and Node 24.21.0. All seven commands used exactly four workspace nodes, six runtime roles, and one graph.

| Command | Result | Observed relation or search |
| --- | --- | --- |
| `legalTopology` | SAT | Source and manifest both have `Backend → Database`. Runtime has `Browser → Ingress → Api → Postgres`, `Initializer → Postgres`, and `Runner → Api`. |
| `legalWorkspaceBoundary` | UNSAT | No boundary counterexample under the legal candidate in either workspace relation. |
| `legalWorkspaceAcyclic` | UNSAT | No cycle counterexample under the legal candidate in either workspace relation. |
| `legalRuntimePaths` | UNSAT | No runtime path counterexample under the legal candidate. |
| `forbiddenWorkspaceEdge` | SAT | Source contains `Frontend → Database`. |
| `workspaceCycle` | SAT | Source contains `Backend → Database → Backend`. |
| `forbiddenRuntimePath` | SAT | Runtime contains `Browser → Postgres`. |

The [historical design evidence](evidence/health-boundary-design.json) captures the original model and JAR hashes, tool versions, exact scopes, named predicate or assertion targets, and every result and witness tuple. The local receipt, named satisfiable instances, and `design-summary.json` are in `artifacts/architecture/alloy-NvT0og/output/`. Run `node architecture/formal.mjs` to reproduce the checks and obtain a new output directory. The receipt unit suite exited 1 before the runner existed and recorded eight passing tests after implementation. Its captured logs are under `artifacts/architecture/design-unit-red.txt` and `artifacts/architecture/design-unit-green.txt`.
