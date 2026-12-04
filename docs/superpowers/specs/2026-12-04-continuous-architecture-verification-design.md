# Continuous Architecture Verification — Phase 1

[Issue #14](https://github.com/benyue1978/quality-engineering-lab/issues/14) | Design baseline `1237987` | 4 December 2026

## Scope

Establish continuous architecture verification around the existing health workflow. Connect architectural requirements to a bounded structural model, observed implementation evidence, existing integration checks, and a blocking CI result. Keep the four existing pnpm workspaces and their ownership boundaries. Phase 2 covers behavioral modeling, model-based testing, and new runtime quality checks as concrete requirements emerge.

[ARCHITECTURE.md](../../../ARCHITECTURE.md) supplies the baseline decisions. The verification guide will explain how to use them. An ADR will record the selection of Alloy for structural checks, the applicability of TLA+/TLC, and the evidence extractor selection.

## Initial requirements and traceability

| Requirement | Acceptance criteria | Evidence |
| --- | --- | --- |
| `ARCH-DEP-001` | The only permitted cross-workspace source and package dependency is `backend → database`. Backend source imports use the public `@lab/database` entry point. Independent Playwright tests use public interfaces. | Alloy workspace boundary assertion, exact extracted workspace graphs, import-target fitness check, and a prohibited-import fixture. |
| `ARCH-DEP-002` | Workspace source and package graphs are acyclic. First-party module imports within each workspace are also acyclic. | Alloy workspace assertions, file-level cycle fitness check, and a cycle fixture. |
| `ARCH-BUILD-001` | The frontend and database build independently. The backend builds with its declared database dependency. | Existing frontend and backend Docker build stages and the database image build. A dedicated database Docker build target compiles TypeScript independently because the initialization image executes source files. |
| `ARCH-ROUTE-001` | The browser calls the backend through same-origin `/api`. The backend is the application's PostgreSQL client. | Separate Alloy runtime topology assertion, existing browser and API health checks, and existing Vercel rewrite configuration check. The Compose and cloud smoke jobs witness the allowed path. Exclusivity of database access is model-checked and only partially verified against the implementation. |

Record stable IDs, ownership, model command IDs, executable check entry points, available CI evidence, and applicability or deferral in a checked-in registry. Keep the allowed-edge policy in the Alloy model. Keep route, entry-point, cycle, and build assertions at the layers that can observe them. The registry connects the two without restating the edge policy. Each requirement has a verified layer and an explicit disposition for other applicable layers. Record unverified requirements and limitations without granting them successful verification status.

## Formal model

The model uses four named workspace nodes for source and manifest dependencies. It uses a separate runtime relation for the browser, logical same-origin API ingress, backend, PostgreSQL, one-shot initializer, and independent test runner. The ingress abstracts Vite, Nginx, and Vercel forwarding. The initializer may connect directly to PostgreSQL and the test runner may call public HTTP endpoints. Test database infrastructure and lifecycle dependencies are distinct from application request edges. Compose startup order and Railway migration sequencing remain covered by their existing pipeline and integration checks.

Run a satisfiability command that requires the representative legal edges, including the backend's dependency on the public database schema and the health request's runtime path. Run assertions over candidate graphs at the documented exact node scopes. Keep the checked properties separate from candidate graph facts so illegal candidates remain satisfiable. A forbidden-edge scenario and a cyclic scenario must each produce a counterexample for the intended assertion. A missing expected instance, an unexpected instance, an unrecognized solver result, or a tool failure fails the command. Retain representative instances and counterexamples with their command IDs.

| Command | Expected result |
| --- | --- |
| Run the legal baseline scenario | Satisfiable, with the required representative edges. |
| Check boundary, path, and cycle assertions under the legal baseline constraints | Unsatisfiable counterexample search at the declared bounds. |
| Check the intended assertion with a forbidden-edge or cyclic scenario | Satisfiable counterexample search. The reported instance must contain the injected violation. |

The edge `backend → database` is permitted by the architecture policy. Its presence in both extracted graphs is expected for the current health baseline and is exercised by the extraction fixture.

Use Alloy with a pinned release, integrity verification, and an explicit Java version. Alloy's relational model fits bounded topology and path constraints. A TLA+/TLC model would be useful when execution order or state transitions raise a concrete safety or liveness question. Defer a new behavioral model in Phase 1 because the selected case concerns topology, and existing checks exercise the current migration and deployment ordering. Document scope, bounds, assumptions, and the extent of each result. Alloy's conclusion is bounded to the modeled nodes and relations.

## Implementation conformance and fitness functions

1. Extract first-party JS and TS imports from the four workspaces, including React source and independent test source. Evaluate dependency-cruiser using a clean-checkout fixture for workspace package imports, relative cross-directory imports, supported aliases, type-only imports, re-exports, and literal dynamic imports. Use its resolved graph when that fixture passes. Record any alternative extractor in the ADR against the same fixture contract. Report unresolved first-party imports and analysis failures as errors. Inventory nonliteral loading and other unsupported patterns as explicit scope limits.
2. Extract internal dependencies independently from workspace manifests, including development, optional, and peer dependencies. Map sources and targets to their owning workspace. Preserve file, specifier, and manifest evidence. Classify `@lab/database` through the workspace manifest and public export mapping so conformance does not depend on a prebuilt `dist` directory. Generated output and external dependencies are outside the graph.
3. Bind both observed edge sets exactly in a generated Alloy input and evaluate the same boundary and cycle predicates used by the design assertions. An extra or missing edge in an observation must not be hidden by a solver choosing a different graph. Report offending edges with their original evidence. Verify the public package entry point and module cycles from file-level evidence where workspace projection loses information.
4. Validate the registry before running checks. Unknown requirement or assertion IDs, missing required mappings, and deleted executable entry points fail validation. Check that every declared formal command and every entry in the suite-owned fitness inventory maps to a requirement. Those inventories are independent of the registry and define what the suite executes. Require a result for each scheduled check. A fixture that removes the sole registry row for a still-declared command must fail, even when all remaining rows are valid. Record existing checks executed in other jobs as linked evidence from the tested revision. Review the meaning of those links and the strength of their assertions in the PR.
5. Reuse existing build and health checks for evidence at their own boundaries. The Compose browser check witnesses the same-origin path, and API readiness witnesses the backend's database read. Cloud smoke remains read-only. The observed traces and dependency graph do not establish that every possible runtime access path was exercised.

In a temporary fixture or disposable checkout, demonstrate that a prohibited frontend import fails with `ARCH-DEP-001` and the source-to-target evidence. Exercise a backend deep import that keeps the allowed workspace edge but fails the public entry-point check. Also exercise a workspace cycle, a file-level cycle, and an incomplete registry entry through the relevant checks. Use deterministic fixtures that run without cloud credentials or changes to a shared database.

## Execution and CI gate

Expose `pnpm test:architecture` as the root command for the registry, structural model, conformance, and source fitness checks. Use a small repository-level verification implementation with the existing Node test runner and JUnit output. Keep model and registry files together under `architecture/` and use the current documentation and reporting conventions. Provide a documented container invocation for the same pnpm command with the pinned Node, pnpm, Java, and Alloy toolchain. Add the command to the local CI entry point. Existing Compose and cloud jobs continue to supply build and running-stack evidence. For `ARCH-BUILD-001`, add a build-only target to `database/Dockerfile` that installs the locked database workspace build dependencies, copies only database sources and required root metadata, and runs `pnpm --filter @lab/database build`. Run that target from the existing `pnpm test:compose` entry point alongside the image builds. Its output is evidence from the required Compose job. Preserve the existing final database initialization image and start command.

Run a dedicated **Architecture verification** job alongside Quick tests for PRs to `main`, pushes to `main`, and manual CI runs. Require its exact `success` result in the existing **Merge gate** on all three events and in the deployment job on its applicable events. A failure, cancellation, missing result, or unexpected skip blocks delivery. Preserve the existing Quick and Compose prerequisites, cloud smoke rules, and branch-protection check name. Give the architecture job read-only repository access and no deployment secrets. Non-`main` branch pushes continue to provide existing Quick feedback.

Publish a CI summary and upload available results and counterexamples on success and failure. Include the tested SHA, tool versions, command and requirement IDs, bounds, and sanitized dependency and solver diagnostics under `artifacts/architecture/`. Reuse JUnit, GitHub Actions summaries and artifacts, and the existing 14-day retention convention. A canceled runner may leave partial evidence. Tests for the gate must exercise the success, failed, canceled, missing, and unexpectedly skipped job results across the applicable events. Check the workflow wiring as well as the evaluator. Verify that both the deployment and Merge gate jobs require the architecture job and that the gate evaluator receives its actual job result.

## Architecture change workflow

Add a concise mandatory workflow to root `AGENTS.md` and link to `docs/architecture/verification.md`. The guide owns the taxonomy, owners, directory layout, local and CI commands, artifacts, traceability, examples, and extension procedure. Include an architecture-change checklist or ADR template with requirement IDs, assumptions, risks, assertions and scope, fitness acceptance criteria, implementation evidence, CI references, and accepted residual risks.

1. During design, record affected requirements, assumptions, risks, and verification obligations. Consider every layer in the matrix, define fitness checks and pass criteria, and document omissions or deferrals.
2. Before implementation, update and run applicable formal checks. Resolve unexpected counterexamples or record and obtain review of explicit limitations. Record scope, bounds, and safety or liveness properties where applicable. Add executable fitness checks as early as feasible, preferably before production changes, and record the reason for any deferral.
3. Implement the change alongside its fitness and conformance checks. Re-run affected checks before merge. Review requirement, model, and check changes together, especially any relaxation. Link local and CI evidence by revision.

### Verification decision matrix

For each change, record applicability, method, expected result, owner, evidence, and rationale for any omitted layer.

| Layer | Decision and evidence |
| --- | --- |
| Design and model | Use Alloy for meaningful dependency, topology, access-path, and relational invariants. Use TLA+/TLC or an equivalent tool when transitions, concurrency, safety, or liveness warrant exploration. Record the rationale whenever either is omitted or deferred. |
| Source and module dependencies | Inspect package declarations, public entry points, actual module edges, and cycles for changed boundaries. |
| API and data contracts | Check affected OpenAPI, HTTP behavior, schema, or migrations with contract, API, and database tests. |
| Component and integration boundaries | Exercise public interfaces and cross-service paths against disposable environments. |
| Infrastructure and deployment | Check affected build, Compose, workflow, or deployment configuration. Use actual run evidence for required deployment checks. |
| Runtime quality attributes | Assess security, reliability, performance, and observability independently. Add scoped measurements or tests for concrete requirements and record any residual risk. |

## Worked example and Phase 1 acceptance

Demonstrate a proposed change that moves the backend health schema import to the public database workspace entry point. Replay it with a disposable fixture derived from the existing design. Before changing the fixture implementation, record the requirement, assumptions, planned checks, and expected outcomes. Run the formal model with the permitted edge plus forbidden frontend and cycle examples, and retain the design-time output. Add the conformance and source fixtures before applying the proposed import to the permitted fixture. Then show the permitted implementation passes, the prohibited implementation fails with the intended ID, and a missing required mapping fails the registry check.

For this example, exercise the source boundary, independent build, and existing health route through Compose. The API and database contracts are unchanged and their existing health evidence is sufficient. No new hosting topology, migration, concurrency, or runtime performance requirement is introduced. Record those layer decisions and the limitations of static and runtime evidence in the walkthrough. Keep the staged evidence distinguishable so readers can tell which checks ran before the fixture change and which ran after it.

Phase 1 is accepted when the walkthrough is reproducible locally and in the container, the baseline and negative cases produce the prescribed results, the traceability checks catch stale mappings, and a GitHub Actions run retains evidence tied to the exact revision. Verify the gate's behavior in Actions and demonstrate a blocked case in a disposable, credential-free CI run or isolated validation context. The implementation PR links Issue #14 and the relevant evidence.

## References

- [Alloy Analyzer](https://alloytools.org/)
- [TLA+ and TLC](https://lamport.azurewebsites.net/tla/tla.html)
- [dependency-cruiser](https://github.com/sverweij/dependency-cruiser)
- [Current CI and delivery stages](../../ci-cd.md)
