# TanStack CMS — Project Status

_Last updated: 2026-10-23_

An agent-native, schema-as-code CMS built on [TanStack Start](https://tanstack.com/start)
and [TanStack DB](https://tanstack.com/db). Developers define content in
TypeScript; editors get a full admin UI; app components read/write content as
live TanStack DB collections; and AI agents (in-app content agent, external MCP
clients, in-page WebMCP tools) operate on the same content through the same
operations — with every agent write routed through a human review queue.

## Repository

- **Upstream:** `github.com/TanStack/cms` (`origin`)
- **Package manager:** pnpm 11.9.0 (workspaces) + nx task orchestration
- **Module type:** ESM
- **Current branch:** `feat/persistent-interfaces` (at `b5c59dc`, even with `main`)

### Worktrees

| Path                                              | Branch                             | Commit               |
| ------------------------------------------------- | ---------------------------------- | -------------------- |
| `/Users/jherr/projects/tanstack/tanstack-cms`     | `feat/persistent-interfaces`       | `b5c59dc`            |
| `/Users/jherr/.codex/worktrees/249c/tanstack-cms` | `main`                             | `b5c59dc`            |
| `/private/tmp/tanstack-base-main`                 | `integrate/base-main`              | `0ddf748` (prunable) |
| `/private/tmp/tanstack-cms-main-review`           | `fix/main-architecture-invariants` | `0918d74` (prunable) |

The two `/private/tmp` worktrees are marked prunable and can be removed with
`git worktree prune`.

## Packages (all `0.1.0`)

| Package                        | Purpose                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `@tanstack/cms-core`           | Schema-as-code, ops registry, server ops/tools, media subsystem, events & hooks |
| `@tanstack/cms-api`            | Server-fn surface wiring ops to TanStack Start                                  |
| `@tanstack/cms-client`         | Client-side TanStack DB collection bindings                                     |
| `@tanstack/cms-cli`            | `tanstack-cms init` scaffolding CLI                                             |
| `@tanstack/cms-ui-react`       | React admin UI (editor, blocks, agent chat, i18n)                               |
| `@tanstack/cms-ui-dom`         | Svelte admin UI                                                                 |
| `@tanstack/cms-store-libsql`   | libSQL storage adapter                                                          |
| `@tanstack/cms-store-postgres` | PostgreSQL storage adapter (+ event outbox)                                     |
| `@tanstack/cms-media-s3`       | S3 media adapter                                                                |
| `@tanstack/flags`              | Feature flags                                                                   |
| `@tanstack/search-core`        | Search engine core                                                              |
| `@tanstack/search-cms`         | CMS ↔ search integration                                                        |
| `@tanstack/search-ai`          | AI-assisted search                                                              |
| `@tanstack/search-client`      | Search client bindings                                                          |
| `@tanstack/search-headless`    | Headless search primitives                                                      |
| `@tanstack/search-ui-react`    | React search UI (faceted search, picks catalog)                                 |

## Apps

- **`app/base`** — Dockerized appliance distribution: a seeded coffee shop with
  database auth, guided onboarding, and reviewable trends reports. Run
  `docker compose up --build` from `app/base`.

## Recently landed (on `main`)

- `b5c59dc` test(base): recorded browser review workflow
- `2b480c6` feat(cms): persistent interfaces, schedules, and subscriptions
- `34dd1e8` / `ca6853c` feat(cms): embed images and videos in Markdown fields
- `8336879` feat(core): nested runtime fields in Base
- `b61d00a` feat(base): database-backed dynamic collection schemas
- `0ddf748` feat(base): self-hosted appliance with database authentication
- `ea583d8` feat(search): faceted search and picks catalog
- `7e2b66b` feat(store-postgres): event outbox on Postgres
- `44fdc4e` feat(core): events & hooks system (sync hooks + durable async events)
- `24fd9d6` feat(store-postgres): PostgreSQL storage adapter

### Markdown-with-media (merged)

Images and videos can be embedded in markdown/textarea/richtext fields when the
field sets `media: true`. Uses pure-markdown video embedding (`![alt](url.mp4)`)
plus a smart `img→video` renderer (shared `Markdown` component), video byte
sniffing (`sniffVideo`/`sniffMedia`), and an `uploadMedia` op. This works around
the no-`rehype-raw` constraint (raw HTML is stripped by `react-markdown` v10).

## Work in progress (uncommitted) — Customer Data Chat

Branch `feat/persistent-interfaces` has an in-flight feature not yet committed.
Changeset: `.changeset/customer-data-chat.md` (minor bumps to cms-core,
cms-api, cms-ui-react).

Shared customer-data chat with permission-filtered tools, JSON execution
receipts, grounded query tables, Markdown replies, and explicit record
approval. Exposes pending versions for optimistic review plus app-specific
server instructions and proposal rendering. Base adds reviewed schema proposals
and server-only local provider configuration for Anthropic and OpenAI.

**New files:**

- `app/base/src/ai.server.ts` — server-only AI provider config (Anthropic/OpenAI)
- `app/base/src/chat.server.ts` — Base chat server fn
- `app/base/src/chat.tsx` — Base chat UI
- `app/base/tests/chat.test.ts` — Base chat tests
- `packages/ui-react/src/components/agent-chat.tsx` — shared chat component
- `packages/ui-react/tests/agent-chat.test.tsx` — chat component tests

**Modified (highlights):**

- `packages/api/src/ops.ts`, `packages/core/src/ops.ts`,
  `packages/core/src/server/cms-ops.ts`, `packages/core/src/server/cms-tools.ts`
  — ops + tools for chat
- `packages/ui-react/src/routes/agent.tsx` — largely refactored (~200 lines
  removed) to use the shared `agent-chat` component
- `packages/ui-react/src/lib/i18n.ts`, `styles.css` — chat strings + styling
- `app/base/src/routes/agent.tsx`, `operations.ts`, `cms.config.ts` — Base wiring
- `docs/api/*` — regenerated API docs
- Deleted: `ARCHITECTURE_REVIEW.md`, `ARCHITECTURE_REVIEW_MAIN.md`

## Pending changesets

`base-db-auth`, `base-runtime-schemas`, `cms-1-0`, `cms-nested-data-fields`,
`customer-data-chat`, `events-and-hooks`, `faceted-search`,
`main-architecture-invariants`, `markdown-with-media`,
`persistent-code-mode-interfaces`, `postgres-storage`, `user-role-mapping`.

## Tooling & test commands

- `pnpm test` / `pnpm test:ci` — full nx run-many suite
- `pnpm test:pr` — nx affected suite (PR scope)
- `pnpm test:types` — `tsc --noEmit`
- `pnpm test:oxlint` — oxlint
- `pnpm test:lib` — vitest
- `pnpm test:knip` — knip (unused exports/deps)
- `pnpm test:docs` — verify doc links
- `pnpm format` — oxfmt
- `pnpm build` / `pnpm build:all` — nx build
- `pnpm dev` / `serve` / `start` — run the `blog` example

## Next steps

1. Finish and commit the Customer Data Chat feature on `feat/persistent-interfaces`.
2. Run the test suite (`pnpm test:pr`) before merging.
3. Merge to `main` and push to origin.
4. `git worktree prune` to clean up the two prunable `/private/tmp` worktrees.
