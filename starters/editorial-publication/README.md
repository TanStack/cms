# Editorial Publication — Editorial publication (class #6)

**Catalog id:** `editorial-publication` · **Status:** exists · **Audience:** both
**Banner app for this class:** none

## Use this when _(from catalog: useWhen)_

- a multi-author news site, magazine, or Ghost-style paid newsletter
- editorial workflow (draft, review, schedule) with paywall gating and issues sent by email
- subscribers log in as site members whose accounts are separate from staff CMS editors

## Do not use this when _(from catalog: doNotUseWhen)_

- one person's blog without paid member tiers or email issue delivery — that is #5, personal-blog
- members enrol in courses and track lesson-by-lesson completion progress or quizzes — that is #14, membership-course

## What this starter proves

- Seams: `S1`, `S3`, `S4`, `S6`
- Matrix stress cells: `Schema & Data`, `Canned Admin`, `UI Primitives`, `Rendering`, `Media`, `Search`, `Auth & Actors`, `Governance`

## Architecture snapshot

- Auth & actors: staff + member
- Rendering: themed public
- Tenancy: single
- Transports used: REST, typed client
- Agent contracts used: /agent

## Scope

**In** _(from catalog: scopeIn)_

- multi-author draft -> review -> schedule editorial workflow
- member actor separate from staff actor (S4)
- one paid membership tier gating paywalled posts
- one email newsletter issue sent to subscribed members

**Deliberately out** _(from catalog: scopeOut)_

- promotions, coupon offers, or subscriber analytics suite
- per-member lesson progress or certificates (belongs to #14)
- physical product catalog or shopping cart (belongs to #8)

## Requires _(from catalog: requires)_

- database
- member auth separate from staff auth
- email delivery provider
- payment adapter for paid tier

## Run it

```bash
pnpm install
pnpm --filter starter-editorial-publication dev
```

## Acceptance tests

Acceptance instance for seams: `S1`, `S3`, `S4`, `S6`.

```bash
pnpm --filter starter-editorial-publication test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
