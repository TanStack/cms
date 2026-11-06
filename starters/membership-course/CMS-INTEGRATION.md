# CMS integration: Membership & Course (`membership-course`)

Catalog row #14 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

One course with ordered lessons and a per-member progress state machine. A single public op, `completeLessonAndQuiz`, enforces drip unlock, prerequisites, and the quiz answer, then issues a certificate once every lesson is done. Members are never CMS staff (S4).

**CMS features it relies on:** collections as course and progress storage, a public `defineOp` that calls `getAs`, `listAs`, `readDocumentAs`, and `commitDocument`, `CmsError` codes, and staff-only `auth.getUser`.

## Files

- [`starters/membership-course/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/membership-course/src/cms.config.ts`](./src/cms.config.ts): `registerMembershipCourseCms()` and `completeLessonAndQuiz`.
- [`starters/membership-course/tests/seam.test.ts`](./tests/seam.test.ts): the S4/S6 suite.

## Features used

### Collections and fields

- `lesson`: `title`, `order`, `dripDayOffset`, `quizAnswer` (text), and `body` (richtext).
- `enrolment`: `memberEmail`, `daysSinceEnrolment`, `completedLessonIdsJson` (textarea holding a JSON array), and `certificateIssued`.

### Read paths and search

- The op reads the stored enrolment with `readDocumentAs` as a named `systemContext` (enrolments are server-owned records it writes back) and the lesson with `getAs(publicContext(), …)`, then lists all published lessons with `listAs(publicContext(), …)` to check prerequisites and completion.

### Writes, review, and revisions

- Progress is written back with `commitDocument`, which skips review as trusted server code. Each step adds an enrolment revision.

### Auth, roles, and access

- `auth.getUser` returns an admin only for `x-actor: staff:instructor`, so `member:*` gets `401` on `listDocumentSummaries`.

### Custom operations

- `completeLessonAndQuiz` (POST, public) throws `FORBIDDEN` for a drip-locked lesson and `BAD_REQUEST` for a missing prerequisite or wrong answer.

## Not used, or left to the app

- **Member identity.** The op checks no session, so any caller who knows an `enrolmentId` can complete lessons and earn its certificate. Member auth is left to the app.
- **Answer and roster privacy.** `quizAnswer` has no `field.access` rule, and enrolments are published. The public `list` op (like the older `listPublishedDocuments`) therefore returns quiz answers and member emails to anonymous callers.
- **Time.** `daysSinceEnrolment` is a stored number, not computed from an enrolment date.
- No lesson rendering, media (video), events (for example a certificate email), search, AI, or import/export.

## Where the README and code disagree

- The README describes "themed public + member course shell", but there are no UI files. The catalog's `Canned Admin`, `UI Primitives`, `Rendering`, and `Media` cells aren't exercised.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/architecture/actors.md`](../../docs/architecture/actors.md): members vs. staff.
- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): field access rules, enforcing access in your own server code, optional database auth.
- [`docs/mcp/operations-registry.md`](../../docs/mcp/operations-registry.md): adding your own operations.
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `getAs`, `listAs`, `readDocumentAs`, `commitDocument`.
- [`docs/architecture/events-and-hooks.md`](../../docs/architecture/events-and-hooks.md).
