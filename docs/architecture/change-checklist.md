# Architecture change checklist

Use this checklist in the proposal or ADR. Link the [verification guide](verification.md) for available layers and commands.

- [ ] Identify changed decisions, affected requirement IDs, owners, assumptions, and risks.
- [ ] Record a decision for design/model, source/module dependencies, API/data contracts, component/integration boundaries, infrastructure/deployment, and runtime quality attributes. Assess security, reliability, performance, and observability separately. Give a reason for omissions and deferrals.
- [ ] Define each fitness function and its expected passing and failing result during design. Name the planned executable check, evidence, owner, and environment.
- [ ] Before implementation, state whether structural and behavioral formal verification apply. Describe the model scope, bounds, and relevant safety or liveness properties. Run applicable checks, link results and counterexamples, and record any accepted limitations.
- [ ] Add executable fitness functions and conformance cases as early as feasible. Record why any check was deferred and what evidence is still pending.
- [ ] In the implementation review, check requirement changes, model assertions, check IDs, and acceptance criteria together. Give an explicit rationale and reviewed residual risk for any weakened rule.
- [ ] Before merge, rerun affected checks. Link CI job and artifact evidence to the actual checked revision and environment. Record failed, pending, and unverified claims.
