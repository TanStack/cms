# CMS integration: Editorial Publication (`editorial-publication`)

Catalog row #6 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

A multi-author publication with paid tiers. Author submissions are staged for review. Readers are separate from staff: they never get a CMS session (S4). Two custom ops handle the reader-facing paywall and sending the newsletter.

**CMS features it relies on:** staged agent-tool writes with `approve`, staff roles (`author`, `editor`, `admin`), `defineOp` with `public` and `content.publish` access, and `getAs`/`listAs` with `where`.

## Files

- [`starters/editorial-publication/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/editorial-publication/src/cms.config.ts`](./src/cms.config.ts): `registerEditorialPublicationCms()`, the `readPublicationIssue` and `sendNewsletterIssue` ops, and the in-memory `sentIssuesOutbox`.
- [`starters/editorial-publication/tests/seam.test.ts`](./tests/seam.test.ts): the S1/S3/S4/S6 suite.

## Features used

### Collections and fields

- `issue`: `title`, `authorName`, `accessTier` (select `free`/`paid`), `scheduledAt` (text), `body` (richtext, required), and `emailSent` (boolean).
- `memberSubscription`: `email` and `tier` (select `free`/`paid`).

### Read paths and search

- `readPublicationIssue` loads the issue with `getAs(publicContext(), …)`. For paid issues it looks up the reader with `listAs(systemContext('…'), { collection: 'memberSubscription', where: { email }, limit: 1 })`, and returns `body: null, paywalled: true` unless that reader's tier is `paid`.
- `sendNewsletterIssue` reads the stored issue as the publisher (`readDocumentAs(ctx.access, …)`, because it writes the issue back) and loads active subscribers with `listAs(systemContext('…', { mode: 'live' }), { limit: 200 })`.

### Writes, review, and revisions

- An author's `create_document`, invoked with the `staff:author` actor, is staged. The test then publishes it with `listPending()` and `approve()`, which is the draft-to-review step.
- `sendNewsletterIssue` writes `emailSent: true` straight back with `commitDocument`.

### Auth, roles, and access

- `auth.getUser` maps `x-actor` to `staff:author` (role `author`), `staff:editor` (role `editor`), or `staff:admin` (role `admin`). Every other value, including `member:*`, gets `null`, so members receive `401` from admin ops.

### Custom operations

- `readPublicationIssue` (GET, `access: 'public'`).
- `sendNewsletterIssue` (POST, `access: 'content.publish'`). It records recipients in the in-memory `sentIssuesOutbox` instead of sending email.

## Not used, or left to the app

- **Member identity.** `readPublicationIssue` trusts the `memberEmail` it's given, and no member session exists. Real member auth, through your own provider or a separate `createDbAuth` table, is left to the app.
- **Paywall is per-op only.** `body` has no `field.access` rule, so the public `get` and `list` ops (and the older `listPublishedDocuments`) return paid bodies to anonymous callers. Subscriber emails are exposed the same way, because subscriptions are committed with `published: true`. Add `field.access`/`collection.access`, or keep these documents unpublished.
- **Scheduling.** `scheduledAt` is a plain text field. The CMS scheduler (`publishAt`) isn't used.
- **No email or payment.** The "email delivery provider" and "payment adapter" in `requires` are an in-memory array and a hand-set `tier`.
- No media, search, AI, hooks, import/export, admin UI wiring, or public rendering.

## Where the README and code disagree

- The README's "draft -> review -> schedule" covers only the first two steps. Scheduling isn't implemented.
- The README lists "REST, typed client" and the `/agent` contract, but the code uses HTTP ops and `invokeAnyOp` only. The catalog's `Media` and `Search` cells aren't exercised.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/architecture/actors.md`](../../docs/architecture/actors.md): why members must never hold staff roles.
- [`docs/agents/review-queue.md`](../../docs/agents/review-queue.md): staging, approval, scheduling.
- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): roles, field access rules, optional database auth.
- [`docs/mcp/operations-registry.md`](../../docs/mcp/operations-registry.md): adding your own operations.
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `getAs`, `listAs`, `readDocumentAs`, `commitDocument`.
