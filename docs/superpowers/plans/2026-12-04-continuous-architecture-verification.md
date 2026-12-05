# Continuous Architecture Verification Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Ship the blocking Phase 1 architecture verification required by [Issue #14](https://github.com/benyue1978/quality-engineering-lab/issues/14).

**Architecture:** Alloy owns the allowed topology and evaluates observed workspace graphs. Independent Node checks extract source and manifest evidence, verify module-level rules, and validate traceability. Existing Compose and cloud checks contribute build and runtime evidence, and the current Merge gate and deployment both require a dedicated architecture job to succeed.

**Tech Stack:** Alloy 6.2.0 CLI, Java 21, Node 24, pnpm 10.34.9, Node test runner, dependency-cruiser candidate, Docker Compose, and GitHub Actions.

---

[Approved specification](../specs/2026-12-04-continuous-architecture-verification-design.md) | Spec commit `d94c253` | Implementation worktree `/Users/song.yue/git/quality-engineering-lab-14`

## Chunk 1: Phase 1 verification and governance

Use `@superpowers:test-driven-development` for regression checks and `@superpowers:verification-before-completion` before reporting completion. Retain the design-time result from Task 1 before changing the worked-example fixture, and retain the test-first fixture result from Task 2. In staged commits, keep governance, test obligations, and traceability changes reviewable alongside their implementation. Run each command from the worktree root unless stated otherwise.

### File ownership and interfaces

| Files | Responsibility |
| --- | --- |
| `architecture/topology.als`, `architecture/formal.mjs`, `architecture/alloy-tool.json` | Structural predicates, named design commands, and machine-readable solver invocation and results. |
| `architecture/dependency-cruiser.mjs`, `architecture/dependencies.mjs`, `architecture/fitness.mjs` | Analyzer options, normalized source/manifest evidence, and exact graph binding plus file-level fitness checks. |
| `architecture/requirements.json`, `architecture/traceability.mjs`, `architecture/architecture.test.mjs`, `architecture/architecture.unit.test.mjs` | Requirement mappings and verification, executable test inventory, and suite tests. |
| `architecture/Dockerfile`, `package.json`, `pnpm-lock.yaml` | Reproducible local and CI entry points, pinned toolchain, and root dependencies. |
| `database/Dockerfile`, `scripts/test-compose.sh` | Isolated database build within the required Compose check. |
| `.github/workflows/ci.yml`, `scripts/deployment-gate.mjs`, `scripts/vercel-config.test.mjs`, `scripts/architecture-gate.test.mjs` | Required architecture job, fail-closed gate, workflow wiring and evaluator tests. |
| `AGENTS.md`, `ARCHITECTURE.md`, `README.md`, `docs/ci-cd.md`, `docs/architecture/` | Policy, checked-in guide, ADR, template, and staged example evidence. |

### Task 1: Verify the formal design

**Files:** Create `architecture/alloy-tool.json`, `architecture/topology.als`, `architecture/formal.mjs`, `architecture/architecture.unit.test.mjs`, `docs/architecture/adr-001-structural-verification.md`, and `docs/architecture/health-boundary-example.md`.

- [x] **Record the example before implementing the fixture.** In the walkthrough, describe a database health schema import that moves from a backend deep import to the public `@lab/database` entry point. Record `ARCH-DEP-001`, assumptions, the decision matrix, and the expected legal topology, prohibited frontend import, rejected backend deep import, and missing-trace result. The fixture starts with a rejected backend deep import. The live health workflow is already on the public entry point.
- [x] **Pin the solver.** Record Java 21, the [official Alloy 6.2.0 JAR](https://github.com/AlloyTools/org.alloytools.alloy/releases/download/v6.2.0/org.alloytools.alloy.dist.jar), and the independently computed SHA-256 `6b8c1cb5bc93bedfc7c61435c4e1ab6e688a242dc702a394628d9a9801edb78d`. Download to a temporary path, verify the checksum before installing into the user cache, and verify existing cached or explicitly provided JARs before executing. Fail on mismatch, missing Java or wrong major, download errors, or solver timeout. Describe bounded analysis and why no Phase 1 behavioral model is proposed in the ADR.
- [x] **Write the red receipt tests.** Test `readAlloyReceipt(receipt, expected)` with the probed 6.2.0 shape: `commands[label]` includes a matching `name`, `type`, and optional `solution` array. Require a nonempty instance list and expected relation tuples for SAT. Accept the absent solution field as UNSAT only for a recognized command in a valid receipt after a successful CLI process. Test invalid JSON, empty receipt, wrong command/type, unexpected SAT/UNSAT, wrong witness relations, and failed CLI exit.

- [x] **Check the receipt test fails.** Run `node --test architecture/architecture.unit.test.mjs`. It must exit nonzero before the runner exists.
- [x] **Implement model and command inventory.** Use closed named singleton sets for four workspaces and six runtime roles. Store source, manifest, and runtime relations separately on a graph. Reuse predicates in named design commands and generated observation commands. The workspace predicate is `edges in Backend->Database`, the cycle predicate is `no iden & ^edges` over the workspace relation, and the runtime predicates constrain legal direct edges and permitted paths to PostgreSQL. Include initializer access, backend access, ingress forwarding and public runner access. Keep candidate facts separate from the predicates under test. Use named assertions and explicit scope counts. Use this command inventory:

  | Command ID | Kind | Expected result |
  | --- | --- | --- |
  | `legalTopology` | run | SAT with backend → database, browser → ingress → backend → PostgreSQL, initializer → PostgreSQL, and runner → public endpoint |
  | `legalWorkspaceBoundary` | check | UNSAT for both workspace dependency relations |
  | `legalWorkspaceAcyclic` | check | UNSAT for cycles in either workspace graph |
  | `legalRuntimePaths` | check | UNSAT for illegal edges or DB paths under the legal runtime scenario |
  | `forbiddenWorkspaceEdge` | check | SAT containing frontend → database |
  | `workspaceCycle` | check | SAT containing backend → database → backend |
  | `forbiddenRuntimePath` | check | SAT containing browser → PostgreSQL |

  Use the following verified starter model. The expected tuples in a receipt are under `commands[id].solution[0].instances[0].values["Graph$0"]`, keyed by relation name. Atom names end in `$0` at these scopes.

  ```alloy
  abstract sig Workspace {}
  one sig Frontend, Backend, Database, Testing extends Workspace {}
  abstract sig Role {}
  one sig Browser, Ingress, Api, Postgres, Initializer, Runner extends Role {}
  one sig Graph {
    source, manifest: Workspace -> Workspace,
    runtime: Role -> Role
  }
  pred allowed[edges: Workspace -> Workspace] { edges in Backend->Database }
  pred acyclic[edges: Workspace -> Workspace] { no iden & ^edges }
  pred runtimeSafe[edges: Role -> Role] {
    edges in Browser->Ingress + Ingress->Api + Api->Postgres +
      Initializer->Postgres + Runner->Ingress + Runner->Api
    no (Browser->Postgres & ^(edges - (Ingress->Role + Role->Ingress)))
  }
  pred legal {
    Graph.source = Backend->Database
    Graph.manifest = Backend->Database
    Graph.runtime = Browser->Ingress + Ingress->Api + Api->Postgres +
      Initializer->Postgres + Runner->Api
  }
  assert BaselineBoundary { legal implies (allowed[Graph.source] and allowed[Graph.manifest]) }
  assert BaselineAcyclic { legal implies (acyclic[Graph.source] and acyclic[Graph.manifest]) }
  assert BaselineRuntime { legal implies runtimeSafe[Graph.runtime] }
  assert RejectFrontend { Graph.source = Frontend->Database implies allowed[Graph.source] }
  assert RejectCycle { Graph.source = Backend->Database + Database->Backend implies acyclic[Graph.source] }
  assert RejectDatabaseBypass { Graph.runtime = Browser->Postgres implies runtimeSafe[Graph.runtime] }
  legalTopology: run legal for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  legalWorkspaceBoundary: check BaselineBoundary for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  legalWorkspaceAcyclic: check BaselineAcyclic for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  legalRuntimePaths: check BaselineRuntime for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  forbiddenWorkspaceEdge: check RejectFrontend for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  workspaceCycle: check RejectCycle for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  forbiddenRuntimePath: check RejectDatabaseBypass for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  ```

- [x] **Run and record the model.** Use `java -jar <verified-jar> exec -c '*' -t json -o <fresh-output-dir> architecture/topology.als`. This interface was probed with 6.2.0 and Java 21. Implement `node architecture/formal.mjs` as the standalone runner. Use a finite timeout, verify exact command coverage and expectation results, and retain machine-readable SAT instances and named counterexamples. Use a fresh output directory for each invocation. Run `node --test architecture/architecture.unit.test.mjs` and `node architecture/formal.mjs`. Both must exit zero with the listed outcomes. Capture actual command IDs, candidate commit or model hash, tool versions, and relations in the worked example as design-time evidence. Commit the model, tests, ADR, and the first example stage before Task 2.

### Task 2: Extract observed graphs and implement fitness checks

**Files:** Create `architecture/dependency-cruiser.mjs`, `architecture/dependencies.mjs`, and `architecture/fitness.mjs`. Modify `architecture/architecture.unit.test.mjs`, `package.json`, `pnpm-lock.yaml`, the ADR, and the worked example.

- [x] **Write extraction and conformance tests before changing fixture implementations.** Create isolated fixtures with `mkdtemp` and automatic cleanup. Assert an import of `@lab/database` from backend resolves to a workspace edge with no `dist`; a relative or alias-based frontend import links to database and is rejected with `ARCH-DEP-001`; a deep backend import links to database but fails the public-entry-point check; a pair of reverse workspace dependencies and an intra-workspace pair produce `ARCH-DEP-002`; and an unresolved first-party alias or package fails. Include type-only imports, re-exports, literal dynamic imports, workspace manifest dev/optional/peer edges, and a controlled empty graph. Use distinct paths to isolate the file-level cycle from the workspace cycle. Use the following observation matrix to make the source and manifest checks independent.

  | Source edges | Manifest edges | Boundary search | Cycle search |
  | --- | --- | --- | --- |
  | backend → database | backend → database | UNSAT | UNSAT |
  | frontend → database | backend → database | SAT | UNSAT |
  | backend → database | testing → backend | SAT | UNSAT |
  | backend → database | backend → database and database → backend | SAT | SAT |
  | empty | empty | UNSAT | UNSAT |

- [x] **Check the graph tests fail.** Run `node --test architecture/architecture.unit.test.mjs`. It must exit nonzero for the new missing behavior.
- [x] **Choose and lock the evidence extractor.** Evaluate `pnpm add -Dw -E dependency-cruiser@18.9.0` against the fixtures and a clean checkout. Use machine-readable resolved output with TypeScript pre-compilation edges enabled. Load each workspace's tsconfig for its own import sources when needed, merge results deterministically, and avoid generated directories and dependencies outside the checkout. Resolve the known public export to its checked-in schema source through the database manifest/export and tsconfig.build output mapping when its published export points at build output. If the candidate cannot satisfy the contract, use the repository's existing TypeScript compiler API, re-run the same fixtures, remove the unused candidate, and record the result in the ADR.
- [x] **Normalize and project evidence.** Export `extractDependencyEvidence(root)` with the resolved first-party source edges `{ fromFile, specifier, toFile, fromWorkspace, toWorkspace }` and internal manifest edges `{ fromWorkspace, toWorkspace, manifest, field, name }`. Store relative POSIX paths and stable ordering. Read the four package names from their manifests. Match ownership by resolved paths and workspace package names. Unresolved or unsupported first-party edges within the declared static analysis scope must fail with their source location. State explicit limits for dynamic nonliteral loading. Fail on missing workspace inputs or a scan that collected no first-party sources. Fixtures check the contract without assuming that every architecture revision must contain backend → database.
- [x] **Bind the graphs into Alloy.** Project source and manifest relations independently and bind each by equality to a sum of mapped tuples or `none`. Serialize from a closed workspace-to-Alloy atom mapping. Run a satisfiability witness for the exact observed graph before checking assertions so an inconsistent observed binding cannot pass vacuously. Check the same boundary and cycle predicates as Task 1. Map any failing tuple and relation back to source or manifest evidence and a requirement ID. Use file edges to check deep/relative imports into database from backend and find module cycles. Capture the full cycle path. Validate the generated model with exact legal, frontend violation, workspace cycle, and empty observations.
  Append the following to a private copy of the model for the legal graph. Replace the two expressions with the closed, sorted projections for each run. Apply the same scope as Task 1 and run only the three `observed*` commands. Require a SAT witness and two UNSAT violation searches. Exercise identical generated commands for negative fixture inputs with the corresponding violation search expected to be SAT.

  ```alloy
  pred observed {
    Graph.source = Backend->Database
    Graph.manifest = Backend->Database
    no Graph.runtime
  }
  assert ObservedBoundary { observed implies (allowed[Graph.source] and allowed[Graph.manifest]) }
  assert ObservedAcyclic { observed implies (acyclic[Graph.source] and acyclic[Graph.manifest]) }
  observedWitness: run observed for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  observedBoundary: check ObservedBoundary for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  observedAcyclic: check ObservedAcyclic for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
  ```

- [x] **Stage the fixture change and prove the evidence.** Show the deep-import form fails before changing the fixture import. Change that fixture to `@lab/database`, then show the permitted form passes and the other isolated variants still fail for their intended reasons. Run `node --test architecture/architecture.unit.test.mjs` and `node architecture/formal.mjs`. Both must exit zero with expected negative results asserted in tests. Record red/green outputs and the graphs in the worked example. Commit the extractor, conformance checks, fixtures, lockfile, and evidence.

### Task 3: Validate traceability and package the suite

**Files:** Create `architecture/requirements.json`, `architecture/traceability.mjs`, `architecture/architecture.test.mjs`, and `architecture/Dockerfile`. Modify `architecture/architecture.unit.test.mjs`, `package.json`, and the worked example.

- [x] **Write traceability regression cases.** Assert failure for an unknown requirement or check ID, a wrong requirement reference, an absent check path, a deleted registry row while its check remains inventoried, and a missing scheduled result. The known IDs are `ARCH-DEP-001`, `ARCH-DEP-002`, `ARCH-BUILD-001`, and `ARCH-ROUTE-001`. Remove the sole mapping for `forbiddenWorkspaceEdge` while leaving that model command declared, and assert the diagnostic names the orphaned command.

- [x] **Check the registry tests fail.** Run `node --test architecture/architecture.unit.test.mjs` before implementing the validator. The new cases must fail.
- [x] **Implement the traceability contract.** Record each requirement's owner, layer dispositions and rationale, formal IDs, fitness IDs and links to outside evidence. Keep model inventory from the named solver commands and keep executable fitness inventory as test descriptors owned by the suite, each with a stable ID and expected requirement. Check both directions. Reject duplicate IDs within an inventory and repeated links within one registry row. Allow a check to serve multiple requirements, and list all of their IDs in its report. For external evidence, verify the declared script, spec, and job identifiers exist. Record which job owns each external result and keep it distinct from current-suite outcomes. The runner must compare scheduled test results against the inventory. Removing a registry row must not remove a test from scheduling. Record the negative result in the walkthrough.
  Use registry rows shaped as `{ id, owner, layers, formalIds, fitnessIds, externalEvidence }`, where `layers` maps each matrix layer to `{ disposition, rationale }` and each external evidence entry carries `{ job, path, entryPoint }`. Distinguish `verified`, `partial`, `deferred`, and `not-applicable`. Require these mappings at minimum:

  | Requirement | Formal IDs | Executable fitness IDs | External checks |
  | --- | --- | --- | --- |
  | `ARCH-DEP-001` | `legalTopology`, `legalWorkspaceBoundary`, `forbiddenWorkspaceEdge`, `observedWitness`, `observedBoundary` | `publicDatabaseEntry`, `boundaryFixtures`, `traceabilityFixtures` | — |
  | `ARCH-DEP-002` | `legalWorkspaceAcyclic`, `workspaceCycle`, `observedAcyclic` | `moduleAcyclic`, `cycleFixtures` | — |
  | `ARCH-BUILD-001` | — | — | `compose`: `scripts/test-compose.sh`, including the database build target |
  | `ARCH-ROUTE-001` | `legalTopology`, `legalRuntimePaths`, `forbiddenRuntimePath` | — | `quick`: Vercel rewrite test. `compose` and `deploy`: health tests in `testing/specs/health.spec.ts`. |

  Before running any formal command or fitness test, compare the registry to the command inventories and fitness descriptors. Refuse to start on validation failure. Then run the independent inventory and finalize one recorded result per scheduled ID. Keep a reusable model-only command for Task 1's design-time workflow. Emit normalized local entries with `{ sha, toolVersions, commandId, requirementIds, bounds, result, evidencePath }`; fitness-only entries omit model bounds. Validate artifact paths as relative to the evidence directory.

- [x] **Wire the root and container entries.** Implement `pnpm test:architecture` as the suite entry, using this command and JUnit output:

  ```sh
  mkdir -p artifacts/architecture
  node --test --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination=artifacts/architecture/junit.xml \
    architecture/architecture.test.mjs
  ```

  Have the suite entry validate the registry, then execute inventory-owned checks. Keep pure unit tests in the same root entry by also passing `architecture/architecture.unit.test.mjs` to the runner; they must exercise the validator, without triggering the full production verification before validation. Call the same architecture command from `pnpm run ci`. Emit SHA, solver expectations and actuals, sanitized normalized graphs, tool versions, and available counterexamples beneath `artifacts/architecture/`. Preserve partial outputs on error, avoid uploading environment data, and limit result ingestion to the current invocation. Use `architecture/Dockerfile` with pinned Node 24, Java 21, pnpm 10.34.9, checked Alloy, and frozen workspace dependencies. Create an isolated install during image build and avoid mounting host `node_modules`.
- [x] **Exercise local and container execution.** Run `pnpm install --frozen-lockfile` and `pnpm test:architecture`. Then run `docker build -f architecture/Dockerfile -t qe-lab-architecture .` and `mkdir -p artifacts/architecture-container`. Run `docker run --rm --user "$(id -u):$(id -g)" -e GITHUB_SHA="$(git rev-parse HEAD)" -v "$PWD/artifacts/architecture-container:/app/artifacts/architecture" qe-lab-architecture`. Use `/app` as the image working directory and provide an already verified, readable JAR in the image for arbitrary UID execution. Both executions must exit zero. Inspect JUnit, result inventory, forbidden-edge and cycle witnesses, and the clean-checkout backend/database edge. Commit the suite, container, and traceability changes.

### Task 4: Verify independent builds and wire CI fail closed

**Files:** Modify `database/Dockerfile`, `scripts/test-compose.sh`, `.github/workflows/ci.yml`, `scripts/deployment-gate.mjs`, and `scripts/vercel-config.test.mjs`. Create `scripts/architecture-gate.test.mjs`. Add the direct root dependency `yaml@2.9.1` to `package.json` and `pnpm-lock.yaml` for structured workflow tests.

- [x] **Write the gate fixtures first.** Run `pnpm add -Dw -E yaml@2.9.1` to use the version already present in the lockfile for workflow parsing. For PR, `main` push, and dispatch, test success and each of `failure`, `cancelled`, `skipped`, and undefined architecture results when all other required stages pass. Preserve existing tests for Quick, Compose, preview and demo. In `scripts/architecture-gate.test.mjs`, parse the actual workflow using `yaml` and require an independent `architecture` job, `deploy.needs` and `merge-gate.needs` to include it, deployment's normalized predicate to equal the complete expected expression shown below so alternate branches cannot bypass the prerequisite, and `merge-gate.env.ARCHITECTURE_RESULT` to receive `needs.architecture.result`. Assert the Merge gate keeps its existing name and `always()` behavior. Exercise the evaluator CLI with `spawnSync` and a minimal synthetic environment so the environment-to-evaluator path is tested. Add `architecture: 'success'` to existing positive gate cases when wiring the evaluator.

- [x] **Check the gate tests fail.** Run `pnpm test:deployment-config`. The new assertions must fail before wiring.
- [x] **Add the database-only build target.** Introduce `build-check` in `database/Dockerfile` as a stage with locked database development dependencies, repository build metadata, and database sources only. Execute `pnpm --filter @lab/database build`. Keep the initialization stage final and its command unchanged. In `scripts/test-compose.sh`, run `docker build --target build-check -f database/Dockerfile .` and capture output in `artifacts/compose/database-build.log` with `tee` under existing `pipefail`. Preserve existing image builds and test-stack teardown. Run the new target directly. It must exit zero without frontend/backend source or builds.
- [x] **Wire the blocking job and prove gate behavior.** Add independent `architecture` beside `quick` in `ci.yml` with the display name `Architecture verification`, job-level `permissions: { contents: read }`, no deployment environment or secrets, a bounded timeout, the Task 3 container command, summary/reporting on success and failure, and upload artifact name `architecture-results`, and retention of 14 days. Print and record the exact `git rev-parse HEAD` from the workflow checkout. Require `needs.architecture.result == 'success'` plus existing dependencies for deployment. Pass `ARCHITECTURE_RESULT` into `deploymentGatePassed` and reject any non-success before evaluating deployment outcomes. Keep manual CI deployment-free. Run `pnpm test:deployment-config` and `bash -n scripts/test-compose.sh`. Both must exit zero.
  Preserve the existing job IDs and use this gate logic in the evaluator and workflow. The deployment job keeps its existing event restriction.

  ```js
  if (quick !== 'success' || compose !== 'success' || architecture !== 'success') {
    return false
  }
  ```

  ```yaml
  deploy:
    needs: [quick, compose, architecture]
    if: ${{ needs.architecture.result == 'success' && (github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main')) }}
  merge-gate:
    name: Merge gate
    if: always()
    needs: [quick, compose, architecture, deploy]
    env:
      ARCHITECTURE_RESULT: ${{ needs.architecture.result }}
  ```

- [x] **Exercise the required Compose path.** Run `pnpm test:compose` and inspect the database build log, init and database reports, and Playwright same-origin API evidence. The existing script manages disposable Compose projects and uses random host ports. Confirm passing independent builds and health assertions. Commit the build and CI changes with tests. [GitHub Actions job dependencies](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds)

### Task 5: Finish the governance guide and validate Phase 1

**Files:** Modify `AGENTS.md`, `ARCHITECTURE.md`, `README.md`, `docs/ci-cd.md`, and `docs/architecture/health-boundary-example.md`. Create `docs/architecture/verification.md` and `docs/architecture/change-checklist.md`.

- [x] **Write the mandatory policy and guide.** Link the guide from `AGENTS.md` and `ARCHITECTURE.md`. In AGENTS, guide, and checklist require design-time verification planning and fitness acceptance criteria, formal checks before implementation where applicable, earliest feasible executable checks, documented exceptions and residual risk, joint review of requirement/model/test changes, and affected checks before merge. Cover all six layers in the approved decision matrix. Explain when Alloy or TLA+/TLC applies and record reasons for omission or deferral, bounds, assumptions, safety/liveness where applicable, and counterexamples. Document owner, taxonomy, command, artifact navigation, and extension examples.
- [x] **Finish the walkthrough and supporting docs.** Add actual revision and artifact identifiers for design, pre-change fitness checks, fixture change, conformance, isolated build and browser evidence. Keep unverified claims explicit, including database access exclusivity outside observed paths. Document local and container invocations in README and the architecture job, gate truth table, and retained evidence in CI docs. Link the example, ADR, and checklist from the guide.
- [x] **Verify before handing off.** Run `git diff --check`, `pnpm test:deployment-config`, and `pnpm run ci`. Repeat the architecture container invocation from Task 3, inspect reports, and inspect the final diff against the approved specification. Commit the governance changes. Then run `git diff --check d94c253..HEAD` to cover the complete committed range. Where implementation delivery is authorized, use a PR tied to Issue #14 and verify a real Actions run:

  ```sh
  gh pr checks --watch
  gh run list --workflow ci.yml --event pull_request --branch codex/issue-14-architecture-verification \
    --json databaseId,headSha,conclusion,url
  gh run view "$run_id" --json headSha,conclusion,jobs,url
  gh run download "$run_id" -n architecture-results -D "$architecture_evidence_dir"
  ```

  Select the run whose PR head revision is the submitted commit. Read the actual `git rev-parse HEAD` printed by the job and compare it to the downloaded report SHA. The checkout may be a PR merge commit and differ from the PR head. Require matching report and checkout SHAs, successful architecture and Merge gate jobs, and the applicable deployment result. Record the run and artifact URLs. Use the credential-free Task 4 fixtures for the blocked case and retain their nonzero evaluator results and workflow-wiring evidence. Never inject failures into a shared environment. If the PR or Actions run is unavailable, report the remote acceptance check as pending.

## Acceptance ownership

| Acceptance area | Evidence |
| --- | --- |
| Legal formal witness, forbidden relation and cycle counterexamples | Task 1 receipts and instances under `artifacts/architecture/` |
| Prohibited source import, deep import, module cycles and exact conformance | Task 2 unit and observation results |
| Stale or missing mappings and reproducible local/container suite | Task 3 JUnit, inventory and container artifacts |
| Independent builds, real browser route and fail-closed delivery | Task 4 Compose evidence, gate evaluator and workflow wiring tests |
| Governance, chronology and actual remote evidence | Task 5 guide, checklist, worked example and revision-matched Actions run |
