# ADR 001. Bounded structural verification

## Context

[Issue #14](https://github.com/benyue1978/quality-engineering-lab/issues/14) makes architecture verification executable for the existing health workflow. The [approved Phase 1 design](../superpowers/specs/2026-12-04-continuous-architecture-verification-design.md) requires evidence for dependency boundaries, independent builds, and the health request path.

## Decision

Use the [Alloy 6.2.0 CLI](https://github.com/AlloyTools/org.alloytools.alloy/releases/tag/v6.2.0) with Java 21. The repository pins the official release asset and its SHA-256 in [alloy-tool.json](../../architecture/alloy-tool.json). The standalone command, `node architecture/formal.mjs`, verifies the JAR before use. It installs a verified download into the user cache or uses the verified JAR named by `ALLOY_JAR`. Run it from the repository root to produce a new invocation directory under `artifacts/architecture/` with the receipt, individual SAT instances, and a design summary.

[The model](../../architecture/topology.als) has one graph, exactly four workspace nodes and exactly six runtime roles. It models source dependencies and manifest dependencies separately. A third relation models application request edges. Ingress stands for Vite, Nginx, and Vercel forwarding. The initializer can access PostgreSQL, and the independent runner can access public HTTP endpoints. Candidate predicates describe the scenarios independently of the properties under check.

The legal witness establishes that the representative topology is satisfiable. Each legal-baseline assertion searches for a violation under those candidate constraints. Each negative command requires an Alloy instance containing the injected edge or cycle. The result covers the named atoms, relations, and candidate constraints. Implementation fitness checks supply separate import-target and file-level evidence. Compose and smoke checks witness the exercised health routes and backend database access. Runtime database access outside the exercised paths remains partially verified.

Phase 1 defers TLA+/TLC. The health import change poses a structural access and dependency question. Compose checks exercise startup dependencies and the release workflow checks migration completion before backend activation. Consider a behavioral model when a concrete transition, concurrency, safety, or liveness requirement calls for state exploration.
