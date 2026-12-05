# Architecture verification

[ARCHITECTURE.md](../../ARCHITECTURE.md) states the system architecture. The [requirements registry](../../architecture/requirements.json) links stable requirement IDs to their owners, formal checks, executable fitness functions, CI evidence, and layer decisions. Use the [architecture change checklist](change-checklist.md) for architecture proposals and ADRs.

## Design and implementation workflow

1. During design, identify affected requirements, assumptions, risks, and verification obligations. Record applicable layers and the reason for any omission or deferral. Define the fitness functions and their acceptance criteria before implementation.
2. Before implementation, update and execute applicable formal checks. Record the model scope and bounds, relevant safety or liveness properties, proof obligations, and counterexamples. Resolve unexpected counterexamples or review and record the accepted limitations and residual risks.
3. Add executable fitness and conformance checks as early as feasible, preferably before changing production code. Record exceptions. Review requirement, model, and test changes together and rerun the affected checks before merge.
4. Link the checked revision, environment, job, and artifacts. Record separately any evidence that remains unverified.

Architecture maintainers own the registry and model. Workspace maintainers own static and build assertions at their boundaries. Integration and delivery maintainers own Compose, Playwright, and deployment evidence. The PR reviewer confirms that a changed requirement, its assertions, and its evidence still agree. A rule relaxation needs explicit rationale and review.

## Verification decision matrix

Record a disposition and reason for every layer. For applicable checks, record the method, owner, acceptance criterion, and evidence.

| Layer | When it applies | Evidence |
| --- | --- | --- |
| Design and model | Topology, dependency, or access-path constraints. State transitions, concurrency, safety, or liveness when those properties matter. | Use Alloy for bounded relational structure. Consider TLA+/TLC for behavioral properties and document assumptions, scope, and reasons for any omission. |
| Source and module dependencies | Workspace edges, public entry points, imports, or cycles change. | Compare actual source and package graphs to the model and check file-level paths. |
| API and data contracts | Public HTTP, schema, or migration behavior changes. | Use OpenAPI assertions, API tests, and disposable PostgreSQL tests. |
| Component and integration boundaries | A public interface or cross-service route changes. | Run Playwright API and browser tests through the affected path. |
| Infrastructure and deployment | Builds, startup, pipelines, or deployment configuration change. | Use isolated builds, Compose, config tests, and actual job/deployment results. |
| Runtime quality attributes | Assess security, reliability, performance, and observability separately for every architecture change. | For each applicable attribute, define the expected behavior or threshold, collect scoped evidence, and record residual risk. |

## Run and inspect

Install locked dependencies and Java 21, then run:

```sh
pnpm install --frozen-lockfile
pnpm test:architecture
```

The host command verifies the pinned Alloy JAR before using it. It downloads a missing JAR to the user cache. Set `ALLOY_JAR` to use an existing copy with the same checksum. Run `node architecture/formal.mjs` for the design-stage model alone. Use the same architecture suite in the pinned container:

```sh
docker build -f architecture/Dockerfile -t qe-lab-architecture .
mkdir -p artifacts/architecture
docker run --rm --network none --user "$(id -u):$(id -g)" \
  -e GITHUB_SHA="$(git rev-parse HEAD)" \
  -v "$PWD/artifacts/architecture:/app/artifacts/architecture" qe-lab-architecture
```

The architecture job uploads `architecture-results` for 14 days. Inspect `junit.xml`, the invocation's `summary.json`, normalized dependency evidence, and the solver receipt paths relative to that invocation directory. Compare the report's SHA with the workflow's checked-out SHA. Keep reports about code, checks, and outcomes. Exclude credentials, absolute machine paths where practical, and environment dumps.

Architecture verification is required for the existing Merge gate and applicable deployment jobs. Compose and the read-only cloud smoke jobs own actual build and runtime evidence. A valid Alloy result applies at the recorded bounds. Static imports cover the supported first-party JS/TS patterns, and positive health probes witness only the exercised runtime paths.

## Extend the checks

Add or update the registry entry, declare required evidence, and supply stable IDs for formal commands and inventory-owned checks. Add a valid witness and a negative scenario before implementing the change. Reuse the model predicates for the observed graphs rather than duplicating the allowed-edge policy. Report failures with the requirement ID and the original edge or observable path. The suite rejects a registry entry that loses its only mapping to an inventoried check.

See the [worked health-boundary example](health-boundary-example.md) for staged evidence and the [tooling ADR](adr-001-structural-verification.md) for the selected scope and alternatives.
