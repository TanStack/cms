# Membership & Course — Gated membership, course & community (class #14)

**Catalog id:** `membership-course` · **Status:** exists · **Audience:** both
**Banner app for this class:** none

## Use this when _(from catalog: useWhen)_

- a course or learning site where members enrol and carry per-person progress state across lessons
- content unlocks via drip schedules, lesson completion, quizzes, or certificates
- access is a per-member progress state machine rather than a binary paywall

## Do not use this when _(from catalog: doNotUseWhen)_

- access is a binary paid/free tier over articles and email newsletters with no per-lesson progress state — that is #6, editorial-publication
- versioned product documentation with no enrolment or progress tracking — that is #7, documentation-kb

## What this starter proves

- Seams: `S4`, `S6`
- Matrix stress cells: `Schema & Data`, `Canned Admin`, `UI Primitives`, `Rendering`, `Media`, `Auth & Actors`, `Bespoke / Generated`

## Architecture snapshot

- Auth & actors: staff + enrolled member
- Rendering: themed public + member course shell
- Tenancy: single
- Transports used: REST, typed client
- Agent contracts used: none

## Scope

**In** _(from catalog: scopeIn)_

- one course with ordered lessons and member enrolment
- drip unlock rules and per-member lesson completion progress state machine
- one quiz and completion certificate
- member actor separate from staff actor (S4)

**Deliberately out** _(from catalog: scopeOut)_

- community discussion forums, member profiles, and UGC moderation
- live cohort video classrooms
- multi-instructor revenue sharing

## Requires _(from catalog: requires)_

- database
- member actor auth with per-member progress storage

## Run it

```bash
pnpm install
pnpm --filter starter-membership-course dev
```

## Acceptance tests

Acceptance instance for seams: `S4`, `S6`.

```bash
pnpm --filter starter-membership-course test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
