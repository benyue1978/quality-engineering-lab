# Pagination log hardening

## Requirement and scope

- Affected requirement: `ARCH-USER-001`, runtime security and observability.
- Keep the public pagination response shape, ordering, limits, and query parameter contract. The cursor remains an opaque string, but its internal representation uses authenticated encryption.
- Keep request paths and upstream status diagnostics useful in Nginx access logs while removing query values and preserving the original path across internal redirects. Suppress Nginx API error diagnostics, which can echo the raw request query.
- Return a generic Fastify 404 for unmatched routes so its default response cannot echo the request URL.
- When a client receives an invalid-cursor response, clear its stale continuation state and explain that refreshing restarts from the first page.

## Assumptions and risks

- `SESSION_SECRET` is private, at least 32 characters, and shared by the backend instances serving a deployment. Derive a separate cursor key with a fixed context for AES-256-GCM authenticated encryption.
- Nginx upstream error diagnostics can include the raw request line. The `/api/` location suppresses these diagnostics; access logs retain upstream address, status, and response time without query values. This removes detailed Nginx error messages for API proxy failures from container logs.
- Existing cursors issued before this change will no longer decode. A client can restart pagination by refreshing to the first page; cursor values are continuation state, not authorization credentials. Cursor expiry is not enforced, and every request still requires the normal authenticated, owner-scoped API access.
- A rollback to a release that predates encrypted cursors cannot read cursors issued by this release, and its UI will not show the new restart guidance. After rollback, discard any saved continuation and refresh from the first page; a successful health check does not prove cursor compatibility. For Compose rollback, keep the query-safe Nginx proxy configuration in service while reverting the backend. If the proxy configuration must also be reverted, keep API traffic offline until equivalent query-free access logging and suppressed API error logging are restored and verified; otherwise legacy readable cursors can appear in newly emitted upstream-failure logs.
- Historical logs written before deployment may retain readable legacy cursors; this change does not redact or change existing log retention. Retain or expire those logs under the environment's existing policy.
- Rotating `SESSION_SECRET` invalidates outstanding cursors along with existing sessions.

## Verification obligations and fitness functions

| Layer | Disposition and acceptance criterion | Evidence |
| --- | --- | --- |
| Design/model | No topology, authorization, or concurrent state transition changes; the Alloy model is unchanged. | Run the existing architecture suite; no new formal predicate applies. |
| Source/modules | No workspace or module boundary changes. | Existing architecture dependency checks. |
| API/data contract | Preserve page ordering, limits, response fields, and query transport; reject tampered or cross-resource cursors. | Backend cursor codec and pagination tests. |
| Component/integration | Normal pagination and unmatched routes do not expose boundary data; internal redirects log the original path without a query; invalid-cursor responses clear stale pagination state and explain how to restart; company and contact proxy failures preserve path/status diagnostics without logging query values. | Frontend component tests and Compose Playwright scenario plus captured backend and Nginx logs. |
| Infrastructure/deployment | Nginx config remains valid, query-free access logging works in the built frontend image, and API error logs cannot echo request queries. | Nginx config assertion, frontend image build, and Compose runtime check. |
| Runtime quality | Application logs omit query strings; API proxy failures retain upstream address, status, and timing in access logs without emitting detailed Nginx error lines. Historical logs may contain legacy readable cursors. | Backend log tests and Compose log assertions using synthetic company/contact names, IDs, current cursors, and legacy cursors. |

## Implementation sequence

1. Add failing cursor privacy and unmatched-route regression tests.
2. Encrypt cursors using a domain-separated key derived from the session secret and make Fastify's not-found response generic.
3. Log the original Nginx request path and upstream diagnostics without query parameters; suppress Nginx API error diagnostics.
4. Clear invalid cursor state in company and contact pagination views and explain the refresh recovery path.
5. Exercise normal requests, unmatched routes, SPA internal redirects, invalid cursors, and upstream failures through the Compose ingress; inspect captured logs for current and legacy cursor data.
6. Run the relevant backend, frontend, configuration, architecture, build, and Compose checks; record checked revision and results in the PR.
