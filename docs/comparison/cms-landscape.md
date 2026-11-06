---
title: TanStack CMS vs Payload, EmDash, Starlight & WordPress
id: cms-landscape
order: 1
description: "How TanStack CMS compares to Payload CMS, Cloudflare EmDash, Astro Starlight, Sanity, and WordPress across schema-as-code, visual editing, access control, AI governance, MCP, storage, and migration."
keywords:
  - tanstack cms
  - payload cms comparison
  - emdash comparison
  - astro starlight comparison
  - wordpress comparison
  - sanity comparison
  - agent-native cms
  - headless cms comparison
---

Modern CMS platforms typically force a choice between two wedges: **code-first developer experience** (TypeScript schemas in git, weak or form-bound editor UX) and **marketer autonomy** (visual page editing, proprietary or opaque content storage). Meanwhile, AI features are usually bolted onto the side with no unified governance across external MCP clients, browser agents, and in-app assistants.

TanStack CMS combines **schema-as-code**, **on-page visual + AI editing**, **role-based access control**, **first-class MCP/WebMCP tool exposure**, and a **single human-approval review gate**, and ships migration skills from the platforms you already run. It runs inside your own TanStack Start app, on storage you choose.

## Feature Comparison

| Feature | TanStack CMS | Payload CMS (v3) | Cloudflare EmDash (1.0) | Astro Starlight | Sanity | WordPress |
|---|---|---|---|---|---|---|
| **Framework Foundation** | TanStack Start + TanStack Router (React) | Next.js (`/app`) | Astro | Astro | Framework-agnostic (Studio in React) | PHP monolith |
| **Storage Engine** | Pluggable `StorageAdapter`: `node:sqlite` by default, libSQL / Turso via `@tanstack/cms-store-libsql`; media on local disk or S3 / R2 via `@tanstack/cms-media-s3` | MongoDB / Postgres / SQLite via Drizzle | SQLite / D1 | Files on disk | Hosted Content Lake | MySQL / MariaDB |
| **Schema Definition** | TypeScript (`defineCms`): 20 field types, Standard Schema validation, collection hooks | TypeScript config files | JSON / TypeScript seed & SQL | Content Collections (Zod + frontmatter) | TypeScript / JS schema objects | PHP / MySQL post types + plugins (ACF) |
| **Rich Text Storage** | GitHub-Flavored Markdown (incl. GFM tables & alerts) + typed `blocks` array | Lexical JSON AST | Portable Text JSON AST | `.md` / `.mdx` files on disk | Portable Text JSON AST | HTML + Gutenberg `<!-- wp:* -->` comments |
| **Routes Shipped from Package** | Yes (`createRoutes(definition)` from `@tanstack/cms-ui-react`; mount, replace, or drop any route by key, optional admin prefix) | Installs route files into Next.js `/app/(payload)` | Astro integration routes | Astro route integration | Studio mounted at route | Built-in PHP routing |
| **On-Page Visual + AI Editing** | Built-in, stable (`Ctrl`/`Option` + click any block or field; inline + AI) | Live Preview (iframe) + separate admin forms | Admin UI forms | Static files (edit in IDE) | Presentation tool (visual editing) | Gutenberg block editor |
| **Conversational Content Agent** | Built-in (`/agent` via `@tanstack/ai`, bring your own model) | Custom / plugin | External via MCP | None | AI Assist (field-level) | Third-party plugins |
| **HTTP MCP Server** | Built-in (`/api/mcp`, authenticated with role-scoped API keys) | Community / custom | Built-in MCP server | None | Official MCP server | Community plugins |
| **In-Page Browser WebMCP** | Built-in, experimental (`unstable_WebMcpBadge` via MCP-B) | None | None | None | None | None |
| **Unified Review Queue** | Built-in roles (`viewer` / `author` / `editor` / `admin`); every agent write (`content-agent`, `mcp`, `webmcp`) and every author save stages to `/review` with diff + audit trail | Drafts; enterprise workflows gated | Drafts / status flag | Git PRs | Releases / drafts | Post statuses / revisions |
| **Drafts, Revisions, Scheduling & i18n** | Drafts on published documents, revision history & restore, `publishAt` / `unpublishAt`, multi-locale document variants | Built-in versions, drafts & localization | Drafts | Git history + Starlight i18n routing | Document history + Releases + plugins | Revisions + cron scheduling + plugins (WPML/Polylang) |
| **AI Image Generation & In-Place Edit** | Built-in UI with your `@tanstack/ai` image adapter (e.g. Gemini via `@tanstack/ai-gemini`) | None built-in | None built-in | None | None built-in | Third-party plugins |
| **Migration Path to TanStack CMS** | Native | [`payload-to-tanstack-cms` skill](../migration/from-payload) (REST + Lexical → GFM + CMS blocks) | [`emdash-to-tanstack-cms` skill](../migration/from-emdash) (`seed.json` + Portable Text → GFM + CMS blocks) | [`astro-starlight-to-tanstack-cms` skill](../migration/from-astro-starlight) (`.md`/`.mdx` → GFM + CMS blocks) | [Sanity migration guide](../migration/from-sanity) (NDJSON + Portable Text → GFM + CMS blocks) | [`wordpress-to-tanstack-cms` skill](../migration/from-wordpress) (WXR + Gutenberg/HTML → GFM + CMS blocks) |

## Where TanStack CMS Excels

### 1. Schema-as-Code *and* On-Page Visual + AI Editing

In most code-first CMSs, TypeScript schemas generate an admin form in a separate `/admin` route, leaving non-technical editors to guess how form fields map to the rendered page.

In TanStack CMS, one `defineCms({ collections, blockTypes })` declaration drives both the `/edit/$collection/$id` admin form *and* the live rendered page (`/p/$id`, `/post/$id`). Users who can write content hold `Ctrl` or `Option` and click any heading, Markdown section, image, or block directly on the page to edit inline or ask the AI assistant to rewrite that single element in place.

### 2. Define Operations Once, Expose to Every Agent

Instead of maintaining separate tool definitions for an internal chatbot, an HTTP MCP server, and browser extensions, TanStack CMS declares its 12 agent tools once in client-safe `opSchemas` (`@tanstack/cms-core`):

- **In-app agent (`/agent`)**: `cmsTools('content-agent')` wraps `opSchemas` in `@tanstack/ai` `toolDefinition().server()` tools for `chat()`.
- **HTTP MCP (`/api/mcp`)**: `cmsMcp` (from `@tanstack/cms-api`) passes `cmsTools('mcp')` to `createMCPServer()` from `@tanstack/ai-mcp/server`.
- **Browser WebMCP (`unstable_WebMcpBadge`)**: registers `opSchemas` on a browser `TabServerTransport` (`@mcp-b/transports`) backed by `/api/cms` (actor `webmcp`).

Add a tool to `opSchemas` and handle it in `runOp()`, and all three agent surfaces gain it immediately. Every surface runs with the caller's role and collection scope, so an agent can never do more than the API key or user behind it.

### 3. Governance for AI Work by Default

Generating drafts with an LLM is easy; trusting an agent not to overwrite production copy is the bottleneck.

TanStack CMS enforces governance at the store boundary:

- Human saves by users with publish rights commit directly (or, on a published document, save a draft until **Publish changes**), recording a numbered revision. Optimistic concurrency rejects stale saves with `CONFLICT`.
- Saves by users without publish rights (authors) and every agent write tool (`create_document`, `update_document`, `delete_document`, `unpublish_document`, `restore_revision`, `schedule_document`) are staged as pending changes with `before`, `after`, `actor`, and `instruction`.
- Nothing staged touches live content until a user with `review.decide` approves it in `/review`, which commits the document, records a revision, and appends to the audit trail.

### 4. Routes Served from a Package

Consuming apps do not scaffold dozens of route files into their repository. `createRoutes(definition)` from `@tanstack/cms-ui-react/virtual-routes` mounts the public, admin, and API routes through TanStack Start's `virtualRouteConfig`, alongside the app's own routes. Your app stays thin:

- `src/cms.config.ts` (your collections, blocks, seed, auth, AI adapters, storage, and media)
- `src/router.tsx` (imports `./cms.config` and constructs the router)
- `vite.config.ts` (adds `tanstackCms()` and `createRoutes(definition)`)

`npx tanstack-cms init` writes or patches all three. Upgrading the packages upgrades every CMS route. When you need control, replace a single route with your own file, drop it, or move the admin under a prefix such as `/admin`.

### 5. High-Fidelity Skills-Based Migrations from Incumbent CMSs

Every major CMS stores rich text differently:

- **Payload v3** uses **Lexical** JSON editor state over a REST API.
- **EmDash** uses **Portable Text** JSON in `seed/seed.json`.
- **Astro Starlight** uses **Markdown / MDX** files with YAML frontmatter on disk.
- **WordPress** uses **Gutenberg block comments + HTML** inside a **WXR XML** export.

TanStack CMS includes four tested migration skills (`.claude/skills/*-to-tanstack-cms`) paired with zero-dependency converter scripts (`lexical-to-markdown.mjs`, `portable-text-to-markdown.mjs`, `mdx-to-markdown.mjs`, `html-to-markdown.mjs` + `parse-wxr.mjs`) and four side-by-side `examples/*-before` and `examples/*-after` reference apps. Each converter preserves **GFM tables**, **GitHub-style callout alerts** (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!CAUTION]`), **code blocks with language metadata**, and exports a `*ToBlocks()` function (`lexicalToBlocks`, `portableTextToBlocks`, `mdxToBlocks`, `htmlToBlocks`) that emits typed CMS blocks (`richText`, `callout`, `code`, `image`, `columns`, `embed`, `cta`).

## Where Other Platforms Fit Better

- **You are not on TanStack Start.** The admin UI and routes are React components for TanStack Start. The engine (`@tanstack/cms-core`) and the HTTP handler (`createCmsApiHandler()` from `@tanstack/cms-api/http`) are framework-agnostic, but the editing experience is not.
- **You want a hosted content platform.** TanStack CMS is a library you deploy with your app; there is no managed cloud, CDN-backed content lake, or hosted Studio.
- **You need real-time co-editing.** Concurrent edits are protected by optimistic concurrency (a stale save gets `CONFLICT`), not merged live.
- **You rely on a large third-party plugin ecosystem.** WordPress and Payload have years of community plugins; TanStack CMS provides first-class extension APIs (`definePlugin`, `defineFieldType`, `defineOp`, collection hooks, webhooks, custom routes, and storage/media adapters), but its third-party ecosystem is newer.
- **You want long-proven visual editing APIs.** The on-page editor (`InteractiveDocument`, `InteractivePageContent`, `InteractivePostContent` in `@tanstack/cms-ui-react/site`) was stabilized for 1.0, and the WebMCP badge (`WebMcpBadge`) is still experimental.

## Performance

The default `node:sqlite` store keeps denormalized, indexed columns for listing and sorting, and a trigram FTS5 index for search. These are p50 timings from the store benchmark on an Apple Silicon laptop with 100,000 documents:

| Operation | p50 |
|---|---|
| Read by id | 0.01 ms |
| Slug lookup | 0.02 ms |
| Commit a document | 0.3 ms |
| Published public query | 1.2 ms |
| Admin list page (sorted by `updatedAt`) | 1.3 ms |
| Title-sorted list | 32 ms |
| Full-text search | 62 ms |
| Sitemap generation | 0.48 s |
| Full export | 0.78 s |

At 10,000 documents, every list-style query is under 4 ms. Reproduce the numbers on your own hardware with `pnpm --filter @tanstack/cms-core bench` from the repository root.

## Production Architecture & Built-In Capabilities

- **Storage adapters**: The default `createSqliteStorage()` (from `@tanstack/cms-core/storage`) writes to `<dataDir>/cms.db` with Node's built-in `node:sqlite` and no native addon. `@tanstack/cms-core/storage` also includes `createD1Storage()` for Cloudflare D1 and `createMarkdownStorage()` for read-only `.md` files with YAML frontmatter (globally or per collection). `createLibsqlStorage()` (from `@tanstack/cms-store-libsql`) targets Turso, a libSQL server, an embedded replica, or a `file:` database. Versioned migrations run automatically on open, or explicitly with `tanstack-cms migrate`. Custom adapters can be checked against the conformance suite in `@tanstack/cms-core/storage/conformance`.
- **Media adapters**: `createLocalMedia()` stores uploads under `<dataDir>/uploads`; `createS3Media()` (from `@tanstack/cms-media-s3`) targets S3, R2, MinIO, or B2 and can redirect `/api/media/<id>` to a public CDN URL. Uploads are checked by magic bytes and size, SVGs are sanitized, and images are served responsively (`?w=640&format=auto`) when `sharp` is installed.
- **Auth, roles, and API keys**: Secure by default. Without `auth`, the admin works only in development. In production you supply `auth: { getUser }` backed by your provider; roles map to permissions (`content.read`, `content.write`, `content.publish`, `content.delete`, `review.decide`, `media.upload`, `media.delete`, `agent.use`, `settings.manage`). Admins mint hashed, optionally collection-scoped `tscms_` API keys for integrations and MCP clients. Cookie-authenticated writes are checked for same-origin, and AI, upload, MCP, and auth endpoints are rate limited.
- **Comprehensive field type system**: 20 field types: `text`, `textarea`, `markdown`, `richtext`, `number`, `boolean`, `image`, `blocks`, `select`, `multiselect`, `relation` (single or `many`), `date`, `datetime`, `json`, `slug`, `email`, `url`, `color`, `group`, and `array`, with `required`, `unique`, `index`, `min`/`max`, field-level access rules, and custom or Standard Schema validators.
- **Editorial workflow**: Drafts on published documents, revisions with restore, scheduled publish and unpublish, singletons, multi-locale variants (`locale`, `translationOf`), referential integrity for relations, and bulk publish/unpublish/delete.
- **SEO and webhooks**: `seoField()` and `cmsHead()` emit titles, descriptions, OpenGraph, canonical URLs, and JSON-LD; `/sitemap.xml` and `/robots.txt` are generated from collections with a `path`; `redirectsCollection()` manages redirects. Webhooks fire on publish, unpublish, and delete (optionally every change), signed with HMAC-SHA256 and retried with backoff.
- **APIs and tooling**: `/api/cms/v1` serves every operation with an OpenAPI 3.1 document and structured `{ error: { code, message } }` errors; `@tanstack/cms-client` infers its types from the server. The `tanstack-cms` CLI handles `init`, `migrate`, `seed`, `export`, `import`, and `backup`.
- **Rich-text and structured block conversion**: All four migration converters preserve headings, inline formatting, nested lists, blockquotes, fenced code blocks with language tags, images with captions, and GFM tables, while extracting callouts, code blocks, multi-column layouts, embeds, and CTAs into typed CMS blocks rendered by `BlockView`.

## Next Steps

- [Migration Overview](../migration/overview) - See how the four CMS migrations work
- [Collections & Fields](../schema/collections-and-fields) - Explore the schema-as-code system
- [Routes in a Package](../architecture/routes-in-a-package) - Learn how `@tanstack/cms-ui-react` shares its route tree
- [Storage](../architecture/storage) - Choose and configure a storage adapter
- [Production Deployment](../deployment/production.md) - Take a TanStack CMS app to production
