# Pagination log hardening

## Requirement and scope

- Affected requirement: `ARCH-USER-001`, runtime security and observability.
- Keep the public pagination response shape, ordering, limits, and query parameter contract. The cursor remains an opaque string, but its internal representation uses authenticated encryption.
- Keep request paths and statuses useful in Nginx access logs while removing query values and preserving the original path across internal redirects.
- Return a generic Fastify 404 for unmatched routes so its default response cannot echo the request URL.

## Assumptions and risks

- `SESSION_SECRET` is private, at least 32 characters, and shared by the backend instances serving a deployment. Derive a separate cursor key with a fixed context for AES-256-GCM authenticated encryption.
- Nginx error diagnostics can include the raw request line. An encrypted cursor may remain visible there, but cannot reveal the boundary name or ID.
- Existing cursors issued before this change will no longer decode. A client can restart pagination by reloading the first page; cursor values are continuation state, not authorization credentials. Cursor expiry is not enforced, and every request still requires the normal authenticated, owner-scoped API access.
- Rotating `SESSION_SECRET` invalidates outstanding cursors along with existing sessions.

## Verification obligations and fitness functions

| Layer | Disposition and acceptance criterion | Evidence |
| --- | --- | --- |
| Design/model | No topology, authorization, or concurrent state transition changes; the Alloy model is unchanged. | Run the existing architecture suite; no new formal predicate applies. |
| Source/modules | No workspace or module boundary changes. | Existing architecture dependency checks. |
| API/data contract | Preserve page ordering, limits, response fields, and query transport; reject tampered or cross-resource cursors. | Backend cursor codec and pagination tests. |
| Component/integration | Normal pagination and unmatched routes do not expose boundary data; internal redirects log the original path without a query; a proxy failure preserves path/status diagnostics without revealing boundary data. | Compose Playwright scenario plus captured backend and Nginx logs. |
| Infrastructure/deployment | Nginx config remains valid and query-free access logging works in the built frontend image. | Nginx config assertion, frontend image build, and Compose runtime check. |
| Runtime quality | Application logs omit query strings; any cursor present in upstream error request lines cannot be decoded without the server secret. | Backend log tests and Compose log assertions using synthetic company/contact names and IDs. |

## Implementation sequence

1. Add failing cursor privacy and unmatched-route regression tests.
2. Encrypt cursors using a domain-separated key derived from the session secret and make Fastify's not-found response generic.
3. Log the original Nginx request path without query parameters.
4. Exercise normal requests, unmatched routes, SPA internal redirects, and upstream failures through the Compose ingress; inspect all captured logs for synthetic names and IDs.
5. Run the relevant backend, configuration, architecture, build, and Compose checks; record checked revision and results in the PR.
