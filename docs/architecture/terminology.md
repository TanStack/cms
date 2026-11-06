---
title: Terminology (Core API Refactor)
id: terminology
order: 7
description: "Shared vocabulary for the TanStack CMS core API refactor: API cancer, locators and nested slugs, document state strategies, change sets, effects, live vs working copy, access contexts, actors, and definition vs runtime config. Marks what exists today and what is planned."
keywords:
  - tanstack cms
  - terminology
  - glossary
  - locator
  - document state strategy
  - change set
  - access context
  - actor
---

The core API is being refactored before 1.0. This page fixes the words used in that work so issues, PRs, and docs mean the same thing. Most of these concepts are **planned**: the names are decided, the code isn't there yet. Each entry says what exists today.

| Term | Status |
| --- | --- |
| [API cancer](#api-cancer) | A name for the problem, not code |
| [Locator](#locator) and [nested slugs](#nested-slugs) | Implemented; the default public path is planned |
| [Document state strategy](#document-state-strategy) | Planned |
| [Change set](#change-set) | Implemented as the pending row; strategy state planned |
| [Effect](#effect) | Planned |
| [Live vs working copy](#live-vs-working-copy) | Implemented; the read mode on the context is planned |
| [Access context](#access-context) and its modes | Planned |
| [Actor](#actor) | Partly implemented; the shape is still being reviewed |
| [Definition vs runtime config](#definition-vs-runtime-config) | Implemented |

## API cancer

Jack's term for an inconsistency that spreads across the API: one concept with several spellings, several verbs, or several layers that each solve it differently. Each copy looks harmless; together they make the API hard to learn and easy to misuse.

Examples (before the refactor): five read verbs (`getPublicDocument`, `readDocument`, `readDocumentBySlug`, `queryDocuments`, `collection().published()`), a camelCase HTTP registry next to a snake_case agent registry, and a `publishedOnly` boolean every caller must remember. The refactor treats each as one thing to fix everywhere, not per call site.

## Locator

**Implemented**, except the public path. A document's canonical public lookup key, generated for every document. By default it is the slug when there is one, otherwise the id (the default `slugOrId` strategy). A collection can replace that rule with a `locatorStrategy`, for example products located by SKU. The default public path derives from the locator, and `path()` becomes an override for custom cases.

The locator lives in the system namespace next to `id`, so a user field named `locator` never collides. It is unique per collection and locale. Lookup by `id` stays available next to lookup by locator.

**Today:** `get({ collection, locator })` resolves through the locator index, and results carry `locator` next to `id`. See [Locators](../schema/collections-and-fields#locators). The default public path and catch-all routes are still planned; public URLs come from each collection's `path()`. The older `getPublicDocument({ slugOrId })` keeps trying the id first and then the slug.

### Nested slugs

**Implemented.** A slug field with `nested: true` may contain slashes (`guides/widgets`). Each segment is validated and slugified on its own. The full locator must be unique, so `guides/intro` and `intro` are different documents. A doc at `guides` may sit next to docs at `guides/intro`. A collection's home page has an explicit empty locator, the slug `/`.

**Today:** without `nested: true`, the `slug` field type still rejects `/`.

## Document state strategy

**Implemented.** The per-collection lifecycle of a document's edits: which actions exist (`edit`, `approve`, `publish`, …), who may take them, and what happens when they do. It's set per app in `defineCms` and can be overridden per collection. Every write passes through the collection's strategy; the strategy decides how much governance happens inside it.

A strategy is a small object. Given the [access context](#access-context), the document and an action, it returns a decision: a new state plus a list of [effects](#effect), or a rejection. It also answers "which actions can this actor take?" and "what is this state called?" for the admin UI. Its state is a serializable value that core stores and never interprets. It's versioned (`legal-review@1`), and a version that removes states must provide `migrate(state)`.

Two built-ins ship, neither written with XState:

- **review**, `reviewStrategy()`, the default: Draft → Pending Review → Approved → Published. Publishers' saves commit (or become a private draft of a published document), and everyone else's stage as **Pending Review**. A reviewer who can't publish approves a change into **Approved**, and a publisher's `publish` applies it; a reviewer who can publish does both at once. `review.autoApprove` (or the `autoApprove` option) approves staged writes at once.
- **direct**, `directStrategy()`: agent and author writes commit at once, for personal apps.

Set one with `defineCms({ documentState })`, and override it per collection with the collection's `documentState`. A strategy can branch on the context, too: the PRM's `ownerDirectAgentReview` commits a person's own saves and sends agent writes through review. Complex flows, such as legal and editorial approval running in parallel, can be written with XState ([Custom Document State Strategies](../agents/custom-strategies)). XState is a documented option, not the engine.

Every write door goes through the strategy: saves, staging, approve, reject, drafts, the scheduler and `tanstack-cms import`. A decision's state is stored with the change set and upgraded with `migrate`; a change set no strategy version can read is stranded and can only be discarded (`listStrandedChangeSets()`). The review page shows each change set's state label and the actions its strategy offers the reviewer.

## Change set

**Implemented, extended later.** The pending edits to one document that aren't live yet. There is exactly one change set per document: new edits coalesce into it. While a published doc has a change set, readers keep seeing the live version.

**Today:** the `pending` row (`UNIQUE (collection, doc_id)`), with a source of `agent`, `draft` or `review`, the strategy's state with its `strategy@version`, and an optional scheduled `publishAt`. Same-source edits coalesce into it; a write from another source is refused with `CONFLICT` while it's open. A commit that changes other fields rebases it onto the new revision, and one that changes the same field invalidates it (audited as a discard with reason `stale`). Parallel approvals are one compound state on that one change set, not several pending rows.

## Effect

**Implemented.** The only way a strategy changes anything. A strategy returns effects and core applies them:

| Effect | Meaning |
| --- | --- |
| `stage()` | Keep the incoming edit in the change set |
| `commit()` | Apply the change set as a new revision |
| `publish(revision?)` | Make a revision live (default: the one just committed) |
| `unpublish()` | Take the document down |
| `schedule({ publishAt, unpublishAt })` | Do it later; the scheduler acts as actor `scheduler`. On a live document with a change set, `publishAt` schedules the change set and the live version stays up |
| `discard()` | Drop the change set |
| `emit(event, payload?)` | Send a strategy-named event through the outbox |

Rules core enforces on every decision, whatever the strategy:

- A decision's effects and new state apply together in one transaction, or not at all.
- A live document's visible content changes only through `publish`. A `commit` on a live doc without `publish` is rejected.
- Audit isn't an effect. Core records the actor, action, from/to state and effects for every decision, including refused ones (with the reason). A stage is audited too: as `transitioned` when it stores strategy state, otherwise as `staged`.
- A decision that receives an incoming change must stage or commit it.
- Strategies can't emit `document.*` events; those are core's.
- Core emits `document.published` and `document.unpublished` from the `publish` and `unpublish` effects, so search, webhooks and connectors work with any strategy. The bus, webhooks and the event stream use the same `document.*` names: `document.published` only when a document goes live, and `document.updated` on every update commit, including a live document's content changing.
- Publish is actor-neutral: the strategy's decision and the caller's permissions govern it. There is no agent publish floor — an agent publishes exactly where the strategy and its permissions allow.

## Live vs working copy

**Implemented.** The **live** version is what readers see: the committed document row with `published` true. Core owns it, whatever strategy a collection uses. The **working copy** is the live version with the change set laid over it: what an editor sees and edits.

**Today:** public reads return live documents, and the editor reads the working copy through `readDocumentWithPending`. **Planned:** which one you get is the [access context](#access-context)'s mode, not a separate verb or a boolean.

## Access context

**Implemented for reads.** A value passed explicitly to every read and write that says who is asking and what they may see. It's built once per request by the host app, never read from the request by core. The usual idiom is a bound handle: `const db = cmsAs(cms, ctx)`, then `db.list({ collection: 'post' })` (the planned spelling is `cms.as(ctx)`). With the `…As(ctx, …)` verbs, forgetting the context is a type error; the deprecated verbs without one read as public, so a forgotten context fails closed. Hooks and event handlers receive it as an argument.

Its **mode** decides which version a read returns:

| Mode | Reads |
| --- | --- |
| `live` | Live documents only (`published` is true). A public context is always `live`. |
| `preview` | The working copy, read-only, for a preview link or token |
| `edit` | The working copy, for editing |

Builders: `publicContext()`, `accessContext({ session })`, `systemContext(reason)` (the reason is required so privileged use stays greppable), and preview-token contexts (`previewContext`, `previewTokenContext`).

**Today:** every read takes a context, and there is no ambient session. Writes still take an optional `session`.

## Actor

**Partly implemented.** Whoever causes a read or write: a signed-in user, a named agent, the scheduler, the system (seeds, migrations, scripts), an import, or an anonymous reader. Every change is attributed to an actor in the audit log. Strategies branch on the actor, so the owner's edits can publish while an agent's edits to the same document stage for review.

**Today:** a session with a `role`, an optional `session.agent`, and actor strings in audit rows (`agent:<name>`, `scheduler`). [Actor Model & Surface Matrix](./actors) describes the intended actor types per surface. The exact actor shape inside the access context is still under review.

## Definition vs runtime config

**Implemented.** An app's CMS setup splits into two files:

- **Definition** (`cms.definition.ts`, built with `defineCmsDefinition` from `@tanstack/cms-core/definition`): pure data. Collections, admin base path, plugin definitions. It imports no React, no TanStack Start and no server code, so build tools such as `createRoutes(definition, …)` and Vite can load it safely. It exposes derived accessors such as `adminBasePath()` and `collections()`.
- **Runtime config** (`cms.config.ts`): extends the definition with auth, storage, AI, ops, event handlers and seed data: `defineCms(definition, { auth, storage, … })`. Nothing from the definition is repeated.

A CI check loads every definition in plain Node to keep it light. An app whose config is already light may keep one file.

**Today:** `defineCms(config)` with one config still works, but `vite.config.ts` mounts the routes with `createRoutes(definition, spec?)`, which reads the admin base path and plugin routes from the definition, so every app has at least a minimal `cms.definition.ts`.
