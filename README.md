# TanStack CMS — POC (monorepo)

A proof-of-concept of the [TanStack CMS concept](./CONCEPT.md): an **agent-native
CMS** built on TanStack Start. Three kinds of user — developers, editors, and AI
agents — operate on the same schema-driven content, and every agent write flows
through one human-approval review queue.

The CMS is extracted into a reusable package, **`@tanstack/cms-core`**, that ships
the engine, the admin UI, _and_ the routes. An app consumes it by supplying only
its content model. This is the groundwork for the concept's migration story
(Payload / EmDash / WordPress → TanStack CMS): each migrated site is just another
thin consumer of the same core.

Built with `@tanstack/ai` (Anthropic for text, Google Gemini "Nano Banana" for
images), `@tanstack/ai-mcp` (MCP server), and `@mcp-b/transports` (in-page WebMCP).

## Layout

```
packages/
  core/              @tanstack/cms-core — the CMS engine + admin UI + routes
    src/
      config.ts        defineCms()/getCmsConfig(): the seam an app injects its model through
      schema.ts        schema-as-code: field/block system → Zod/forms/renderer/tools
      ops.ts           the CMS operation registry (client-safe, shared)
      server/          store, cms-ops (runOp), cms-tools, api (server fns), mcp, images, media
      components/      blocks-view (public renderer)
      lib/             webmcp, media-img
      routes/          the CMS route set (admin, agent, review, public, api) — createFileRoute
      index.ts         client-safe barrel · server.ts  server-only barrel
examples/
  blog/              a thin consumer app (the original POC's content model)
    src/cms.config.ts  defineCms({ collections, blockTypes, seed }) — the ONLY app-specific CMS code
    src/router.tsx     imports ./cms.config (registers the model), builds the router
    vite.config.ts     points the router generator at the core package's routes dir
  payload-*/ astro-starlight-*/      before/after migration pairs, each with a
  emdash-*/ wordpress-*/               MIGRATION.md (see examples/README.md)
```

## Routes defined in another package

The thing this restructure set out to prove: **a TanStack Start app can serve
routes that physically live in a separate package.** It works seamlessly via
`@tanstack/virtual-file-routes` — the consuming app mounts the core package's
routes via `virtualRouteConfig`:

```ts
// examples/blog/vite.config.ts
import { cmsVirtualRoutes } from '@tanstack/cms-core/virtual-routes'

export default defineConfig({
  plugins: [
    tanstackStart({
      router: {
        virtualRouteConfig: cmsVirtualRoutes(),
      },
    }),
  ],
})
```

`cmsVirtualRoutes()` exposes all core routes — pages (`/`, `/edit/...`, `/p/...`),
the agent/review UIs, and the server routes (`/api/cms`, `/api/mcp`, `/api/media/...`) —
while keeping the consuming app's `routesDirectory` free for custom application routes.

The route files are type-checked in the **consuming** app (where the route-tree
augmentation exists), so `@tanstack/cms-core`'s own `tsc` excludes `src/routes`.

## How an app consumes the core

One file. `examples/blog/src/cms.config.ts` defines the collections and block
palette and calls `defineCms`:

```ts
import { defineCms } from '@tanstack/cms-core'
export const cms = defineCms({ collections, blockTypes, seed })
```

`router.tsx` imports it for its side effect so the model is registered before any
loader or server function runs. Core modules read it lazily through
`getCmsConfig()` — so the same store, server functions, admin UI, and routes serve
any content model, and the data/media live under the _app's_ `.data/` dir.

## What works

- **Schema-as-code & end-to-end TypeScript inference** — one field/block definition (`defineCms`, `defineCollection`, `defineBlock`) drives the Zod schema, admin forms, block editor, public renderer, and agent/MCP tool schemas, plus static TypeScript inference via `InferDoc<TCollection>`, `InferBlock<TBlock>`, and module augmentation on `Register`.
- **13 field types & field metadata** — `'text'`, `'textarea'`, `'markdown'`, `'number'`, `'boolean'`, `'image'`, `'blocks'`, `'select'`, `'multiselect'`, `'relation'` (single or `many`, with automatic `populateRelations`), `'date'`, `'datetime'`, and `'json'`, with per-field `required`, `defaultValue`, and `description` hints surfaced in forms and AI tool schemas.
- **SQLite persistence (`node:sqlite`)** — zero-native-addon SQLite store in `<dataDir>/cms.db` with WAL mode, automatic one-time import from legacy `.data/cms.json`, singleton collections (`isSingleton: true` / `readSingleton()`), full historical `revisions` with one-click/tool restore, scheduled auto-publishing (`publishAt`), i18n locale/translation linking (`locale`, `translationOf`, `translations`), full-text and field-filtered `queryDocuments({ populate })`, and collection lifecycle `hooks` (`beforeChange`, `afterChange`, `afterRead`, `beforeDelete`).
- **Extensible block-based content, SEO metadata + renderer** — `<BlocksView />` and `<BlockView />` render built-in blocks, custom `BlockType.component` React components passed in `defineCms({ blockTypes })`, and a generic fallback card for custom migrated block types, with slug and ID routing at `/p/:id` and `/post/:id`, automatic `<head>` SEO/OpenGraph tags via `cmsHead()`, and reusable `<SiteShell />` / `<DocsLayout />` shells for custom routes.
- **On-page agent & visual editing** — type a sentence on a rendered page or click any block/field to edit with AI in place, preview live, and save.
- **Complete CRUD in the admin UI + conversational agent** — search, status-filter (`published` / `draft` / `scheduled`), and create (`+ New`) documents in `/content`; edit fields, manage revisions/schedules/translations, browse the Media Library, and delete with confirmation in `/edit/:collection/:id`; or converse with the content agent in `/agent`.
- **Governance / review queue** (`/review`) — every agent write (`create`, `update`, `delete`, `unpublish`, `restore_revision`, `schedule_document` across content agent, external MCP, and in-page WebMCP) coalesces per document in `pending` and lands in one queue with before/after diffs (including `Approve`, `Approve & Publish`, and destructive delete previews) + an immutable audit trail.
- **12 shared agent operations across 3 surfaces** — `opSchemas` exposes `list_collections`, `list_documents`, `read_document`, `create_document`, `update_document`, `delete_document`, `unpublish_document`, `search_documents`, `list_revisions`, `restore_revision`, `schedule_document`, and `list_translations` simultaneously to `/agent`, `/api/mcp`, and in-page WebMCP (`/api/cms`).
- **Pluggable auth, AI adapters & MCP security** — plug in Better Auth / Clerk / OAuth or `createMockAuth()` via `defineCms({ auth })` with automatic draft isolation on public routes; customize LLMs via `defineCms({ ai: { textAdapter, imageAdapter } })`; and secure `/api/mcp` with `defineCms({ mcp: { apiKey, requireAuth } })` or `CMS_MCP_API_KEY`.
- **AI images & media management** — upload (`png`, `jpg`, `webp`, `gif`, `avif`, `svg`), browse/delete in the media library, text-to-image, and in-place image editing (Google Gemini "Nano Banana").

## Run

```bash
# examples/blog/.env.local (git-ignored) — the agents need real keys:
#   ANTHROPIC_API_KEY=...   (text agents, or provide defineCms({ ai: { textAdapter } }))
#   GEMINI_API_KEY=...      (image generation/editing, or provide defineCms({ ai: { imageAdapter } }))
#   CMS_MCP_API_KEY=...     (optional Bearer/API key for /api/mcp)
pnpm install
pnpm dev                    # → examples/blog on http://localhost:3003
pnpm test:types             # tsc --noEmit across the workspace
```

`pnpm dev` / `build` / `start` proxy to the `blog` example. Content, revisions, review queue items, and audit logs persist to `examples/blog/.data/cms.db` (SQLite WAL), and images to `examples/blog/.data/uploads/` (both git-ignored, seeded on first run from `cms.config.ts`).

## Migration skills

Each migration is packaged as a Claude Code skill that drives the whole port —
discover the source, scaffold a thin core consumer, map collections/fields/blocks,
migrate content, verify parity, and emit a gap report:

- **[`payload-to-tanstack-cms`](./.claude/skills/payload-to-tanstack-cms/SKILL.md)**
  — the hard case. Converts **Lexical** editor-state to Markdown over the live
  Payload REST API. Worked output: `examples/payload-before` →
  `examples/payload-after`; the skill's generic data migrator reproduces that app's
  seed byte-for-byte.
- **[`astro-starlight-to-tanstack-cms`](./.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md)**
  — the easy inverse. Starlight bodies are already Markdown **files on disk**, so
  the migrator reads the filesystem (no server, no rich-text conversion) and carries
  bodies over 1:1; the gap is MDX components + the sidebar/nav tree. Worked output:
  `examples/astro-starlight-before` → `examples/astro-starlight-after`.
- **[`emdash-to-tanstack-cms`](./.claude/skills/emdash-to-tanstack-cms/SKILL.md)**
  — both at once. EmDash (Cloudflare's Astro-native CMS) stores rich text as
  **Portable Text** (structured JSON → needs a converter, like Payload) but exposes
  it through an auth-free `seed/seed.json` the migrator reads off disk (like
  Starlight). Worked output: `examples/emdash-before` (a real `npm create emdash`
  blog) → `examples/emdash-after`.
- **[`wordpress-to-tanstack-cms`](./.claude/skills/wordpress-to-tanstack-cms/SKILL.md)**
  — the classic. Reads a **WXR export** off disk; bodies are **HTML / Gutenberg
  block markup**, so the converter handles both Gutenberg and classic-editor content
  and resolves featured images via `_thumbnail_id`. Worked output:
  `examples/wordpress-before` (a WXR export) → `examples/wordpress-after`.

All four migration pairs are built; each `*-after` has a `MIGRATION.md`.

## Deliberately out of scope (this POC)

Remote multi-tenant libsql/Turso replication (uses local `node:sqlite` in `.data/cms.db` — swap `packages/core/src/server/store.ts` for remote drivers), per-collection MCP servers, and metered billing. The `navigator.modelContext` native WebMCP API is Chrome-flag-only in 2026, so this uses the installable MCP-B transport instead.
