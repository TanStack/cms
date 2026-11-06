# CMS integration: Contact Cards (`contact-cards`)

Catalog row #10 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json) · banner app: [PRM](../../docs/starters/prm.md)

## Summary

A bespoke people-and-relationships app on the CMS database. It has custom card, timeline, and review views built only from Headless UI Primitives, and an `/ask`-style read-only op with citations. An `agent-actor` role makes agents' writes land in Review. The only canned-admin surface is Review.

**CMS features it relies on:** a relation, a custom role via `defineCms({ roles })`, staged `save_document` writes with `approve`, `queryDocumentSummariesAs` search, a `content.read` op, and `@tanstack/cms-ui-react/primitives` (`AdminShell`, `FieldInput`, `Diff`, `CommentsPanel`).

## Files

- [`starters/contact-cards/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/contact-cards/src/cms.config.ts`](./src/cms.config.ts): `registerContactCardsCms()`, the `askContacts` op, `REVIEW_ONLY_ROUTES_CONFIG`, and `SEED_PEOPLE`.
- [`starters/contact-cards/src/views.tsx`](./src/views.tsx): `PersonCardView`, `RelationshipTimelineView`, and `ContactCardsReviewScreen`.
- [`starters/contact-cards/tests/seam.test.ts`](./tests/seam.test.ts): the S1/S3/S5/S6 suite, which also checks that `views.tsx` imports only `/primitives`.

## Features used

### Collections and fields

- `person`: `name`, `whatTheyDo`, `specialty` (select facet), and `organization`.
- `relationship`: `summary`, `person`, and `occurredAt` (date).

### Relations

- `relationship.person` is a `relation` to `person`. The timeline view takes pre-shaped rows, and nothing populates the relation.

### Read paths and search

- `queryDocumentSummariesAs(ctx, { search, columns })` searches free text over the FTS index, which also matches `specialty` values.
- `askContacts` filters the results by `specialty` in memory and returns an answer string plus `person:<id>` citations, or `"Not in the data."`.

### Writes, review, and revisions

- An `agent:card-assistant` actor's `POST /api/cms/v1/ops/save_document` with `create: true` is staged (`getAs(ctx, { …, staged: false })` returns `null`) until `approve()`.

### Auth, roles, and access

- `roles: { 'agent-actor': ['content.read', 'content.write', 'agent.use'] }` is a custom role with no `content.publish`.
- `auth.getUser` maps `x-actor: agent:*` to `agent-actor` and `ask-reader` to `viewer`. A missing header or any other value maps to `admin`.

### Custom operations

- `askContacts` (GET, `content.read`) is the read-only `/ask` contract.

### Admin UI and UI primitives

- `views.tsx` uses `FieldInput` for the person form, plus `AdminShell`, `Diff` (approve/reject), and `CommentsPanel` for the review screen.
- `REVIEW_ONLY_ROUTES_CONFIG` (`{ public: false, admin: ['review'] }`) mounts only the `review` admin route, plus the API, through `createRoutes(definition, …)`. The test checks the mounted paths.

## Not used, or left to the app

- **`/ask` uses no model.** It's a deterministic search op, and `@tanstack/ai`/`@tanstack/ai-mcp` (dev dependencies) and `@tanstack/cms-client` are never imported.
- **No route mount or app shell.** The views are exported components, and no `vite.config.ts` passes `REVIEW_ONLY_ROUTES_CONFIG` to `createRoutes`.
- The `/api/mcp` endpoint isn't called. The agent write goes through the HTTP ops endpoint.
- No media, hooks, events, import/export, or public rendering. Enrichment and event views belong to PRM, and the test asserts they're absent.

## Where the README and code disagree

- The README's "/ask, /agent" and "per-agent actors" exist as a search op and a header-mapped role. No content agent (`/agent` route or model) is configured.
- The README lists `MCP` as a transport, but only the HTTP ops endpoint is exercised.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/starters/prm.md`](../../docs/starters/prm.md): the banner app for this class.
- [`docs/api/cms-ui-react.md`](../../docs/api/cms-ui-react.md): `AdminShell` and the Headless UI Primitives.
- [`docs/agents/review-queue.md`](../../docs/agents/review-queue.md) and [`docs/agents/content-agent.md`](../../docs/agents/content-agent.md).
- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): custom roles.
- [`docs/mcp/http-mcp-server.md`](../../docs/mcp/http-mcp-server.md).
- [`docs/tutorials/faceted-search.md`](../../docs/tutorials/faceted-search.md): for real facets beyond FTS plus in-memory filtering.
