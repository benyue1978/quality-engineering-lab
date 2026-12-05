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

The approved design was committed at `d94c253736851800ad605e57e5d84c10bbfe0104`. The candidate model SHA-256 was `dcf3be97e09d2b0df6a7d1b9beab8120642f1d20ac97f4972be4ffd9cfd681f5`. It used Alloy 6.2.0, Java 21.0.8, and Node 24.21.0. All seven commands used exactly four workspace nodes, six runtime roles, and one graph.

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

## Dependency checks before and after the fixture edit

The extraction and conformance tests exited 1 before implementation with seven missing-behavior failures. After implementing the checks, the same disposable health fixture was evaluated with each import. The deep import from `backend/src/health.ts` reached `database/src/schema.ts` and exited 1 with `ARCH-DEP-001` from `publicDatabaseEntry`. After changing that fixture file to `@lab/database`, the check resolved the same target and exited 0. The repository’s production health implementation needed no edit.

All observed runs produced a SAT witness for the exact source and manifest projections. The boundary and cycle columns report searches for counterexamples.

| Case | Source graph | Manifest graph | Boundary | Cycle | Fitness evidence |
| --- | --- | --- | --- | --- | --- |
| Deep import before edit | Backend → Database | Backend → Database | UNSAT | UNSAT | `ARCH-DEP-001` points to the relative import into the schema. |
| Public import after edit | Backend → Database | Backend → Database | UNSAT | UNSAT | Public entry-point check passes. |
| Frontend path alias | Frontend → Database | Backend → Database | SAT | UNSAT | `ARCH-DEP-001` links `frontend/src/health.ts` to the schema. |
| Prohibited manifest dependency | Backend → Database | Testing → Backend | SAT | UNSAT | `ARCH-DEP-001` identifies `testing/package.json` and its dev dependency. |
| Workspace cycle | Backend → Database | Backend → Database → Backend | SAT | SAT | `ARCH-DEP-001` identifies the reverse manifest edge. `ARCH-DEP-002` identifies the full manifest cycle. |
| Module cycle | Empty | Empty | UNSAT | UNSAT | `ARCH-DEP-002` reports `backend/src/a.ts → backend/src/b.ts → backend/src/a.ts`. |
| Empty relations | Empty | Empty | UNSAT | UNSAT | Both file fitness checks pass. |

The checks used dependency-cruiser 18.9.0 with Alloy 6.2.0, Java 21.0.8, and Node 24.21.0. The formal and dependency test files recorded 22 passing tests. The standalone design run reproduced the seven prior results. A clean archive at revision `9cc458939414bf1e5613fcbbcf7680dc1bba0046` resolved the public source edge and confirmed the legal manifest graph with no database build output or installed workspace links.

Run `node --test architecture/architecture.unit.test.mjs architecture/dependencies.test.mjs` to replay the fixture assertions. The [historical observation evidence](evidence/health-boundary-observed.json) records candidate file hashes, exit results, observed graphs, and the requirement-linked diagnostics. The local run retained the full receipts, named Alloy instances, and staged console output under `artifacts/architecture/task2/`.
