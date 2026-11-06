# CMS integration: Team Ops (`team-ops`)

Catalog row #11 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

A staff-only job-tracking app with zero public surface. Field-level access hides cost and sign-off fields from technicians. Technicians' saves land in review, managers approve them, and each decision is written to the audit log.

**CMS features it relies on:** `field.access` read/write rules, the built-in `author` role's no-publish staging, `listPending`/`approve`, `listAudit`, and redaction in `listDocumentSummaries`.

## Files

- [`starters/team-ops/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/team-ops/src/cms.config.ts`](./src/cms.config.ts): `registerTeamOpsCms()` and `TEAM_OPS_ROUTES_CONFIG`.
- [`starters/team-ops/tests/seam.test.ts`](./tests/seam.test.ts): the S1/S3/S4/S6 suite.

## Features used

### Collections and fields

- `jobOrder` fields: `jobCode`, `status` (select `queued`/`in-progress`/`completed`), `technicianNotes`, `unitCostCents`, and `managerSignOff`.
- `unitCostCents` and `managerSignOff` both carry `access: { read: ['admin'], write: ['admin'] }`.

### Read paths and search

- Through the built-in `listDocumentSummaries` op, the technician's rows omit `unitCostCents`, while the ops-manager sees it.

### Writes, review, and revisions

- A technician's `save` with `publish: true` is staged, because the `author` role has no `content.publish`.
- `approve()` commits the staged change, and `listAudit()` then holds an `approved` entry for `job-101`.

### Auth, roles, and access

- `auth.getUser` maps the `x-team-role` header: `technician` becomes the built-in `author` role and `ops-manager` becomes `admin`. A missing header or `anonymous` gets `null`, which means `401`.

### Admin UI and UI primitives

- `TEAM_OPS_ROUTES_CONFIG` (`{ public: false, admin: ['content', 'edit', 'review'] }`) mounts the content list, editor and review queue, plus the API, with `public`, `agent`, and `settings` off. The test checks the mounted paths.

## Not used, or left to the app

- **One approval step.** The catalog's "multi-step approval chain" is a single `approve()`, and the test calls it server-side without the manager's session. Extra steps would need assignment (`_assignee`) or custom ops.
- **The audit log records review decisions.** Field-level change history lives in revisions (`listRevisionsAs`), which the starter doesn't read.
- No route mount (`createRoutes`), bespoke ops board UI, custom roles, inventory collection, search, media, hooks, AI, or import/export.

## Where the README and code disagree

- The README describes a "bespoke app shell", but there are no UI files. The catalog's "inventory / job tracking" covers job orders only.
- "Immutable audit trail of field changes" is tested as a review-decision audit entry.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): roles and permissions, field access rules.
- [`docs/agents/review-queue.md`](../../docs/agents/review-queue.md): who commits, who drafts, revisions.
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `listPending`, `approve`, `listAudit`, `listRevisionsAs`.
- [`docs/schema/collections-and-fields.md`](../../docs/schema/collections-and-fields.md): access control.
- [`docs/api/routes-and-endpoints.md`](../../docs/api/routes-and-endpoints.md): `createRoutes(definition, spec)`.
