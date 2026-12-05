# ADR 001. Bounded structural verification

## Context

[Issue #14](https://github.com/benyue1978/quality-engineering-lab/issues/14) makes architecture verification executable for the existing health workflow. The [approved Phase 1 design](../superpowers/specs/2026-12-04-continuous-architecture-verification-design.md) requires evidence for dependency boundaries, independent builds, and the health request path.

## Decision

Use the [Alloy 6.2.0 CLI](https://github.com/AlloyTools/org.alloytools.alloy/releases/tag/v6.2.0) with Java 21. The repository pins the official release asset and its SHA-256 in [alloy-tool.json](../../architecture/alloy-tool.json). The standalone command, `node architecture/formal.mjs`, verifies the JAR before use. It installs a verified download into the user cache or uses the verified JAR named by `ALLOY_JAR`. Run it from the repository root to produce a new invocation directory under `artifacts/architecture/` with the receipt, individual SAT instances, and a design summary.

[The model](../../architecture/topology.als) has one graph, exactly four workspace nodes and exactly six runtime roles. It models source dependencies and manifest dependencies separately. A third relation models application request edges. Ingress stands for Vite, Nginx, and Vercel forwarding. The initializer can access PostgreSQL, and the independent runner can access public HTTP endpoints. Candidate predicates describe the scenarios independently of the properties under check.

The legal witness establishes that the representative topology is satisfiable. Each legal-baseline assertion searches for a violation under those candidate constraints. Each negative command requires an Alloy instance containing the injected edge or cycle. The result covers the named atoms, relations, and candidate constraints. Implementation fitness checks supply separate import-target and file-level evidence. Compose and smoke checks witness the exercised health routes and backend database access. Runtime database access outside the exercised paths remains partially verified.

Phase 1 defers TLA+/TLC. The health import change poses a structural access and dependency question. Compose checks exercise startup dependencies and the release workflow checks migration completion before backend activation. Consider a behavioral model when a concrete transition, concurrency, safety, or liveness requirement calls for state exploration.

## Dependency evidence

Pin dependency-cruiser 18.9.0 for machine-readable source resolution. The disposable checks cover TypeScript path aliases, relative imports, type-only imports, re-exports, literal dynamic imports, and deep workspace subpaths. A clean checkout archive with no database build output or installed workspace links resolved the health import to `database/src/schema.ts`. The analyzer loads each source workspace’s own TypeScript configuration and uses the database package manifest and TypeScript build output mapping to bind its public entry point to a checked-in source file.

The scan starts from JS and TS sources, including JSX, TSX, tests, declarations, and configuration modules, in the four workspaces. It retains first-party targets in those workspaces, including local assets referenced from source. Generated directories, hidden entries, dependencies outside the four workspaces, and external package graphs are out of scope. Known workspace names and their scoped namespaces, configured TypeScript paths, package subpath imports beginning with `#`, and relative paths identify first-party candidates. Unresolved first-party candidates fail with the source file and the line where available. Bare names outside these categories are treated as external unless they resolve into a workspace. Published workspace subpath bypasses that resolve to local files remain visible to the boundary checks.

The scan inventories nonliteral `import()`, nonliteral direct `require()`, and `import.meta.glob` call sites without claiming target resolution. Custom loaders and aliases defined only by bundler plugins are outside this static scope. Module-cycle checks use statically resolved file edges. Manifest evidence is independent and includes dependencies, dev dependencies, optional dependencies, and peer dependencies.

The observed Alloy model binds source and manifest relations independently and requires an exact SAT witness before interpreting either assertion. Alloy 6.2.0 requires a binary empty relation for these fields, so the generated model binds an empty projection with `none->none`. The observed model uses the design’s workspace boundary and acyclicity predicates and identifies forbidden tuples in the counterexamples.
