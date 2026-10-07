---
title: TanStack CMS vs Payload, EmDash, Starlight & WordPress
id: cms-landscape
order: 1
description: "How TanStack CMS compares to Payload CMS, Cloudflare EmDash, Astro Starlight, Sanity, and WordPress across schema-as-code, visual editing, AI governance, MCP, and migration."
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

TanStack CMS (`@tanstack/cms-core`) combines **schema-as-code**, **on-page visual + AI editing**, **first-class MCP/WebMCP tool exposure**, and a **single human-approval review gate** — and ships automated migration skills from the platforms you already run.

## Feature Comparison

| Feature | TanStack CMS (`@tanstack/cms-core`) | Payload CMS (v3) | Cloudflare EmDash (1.0) | Astro Starlight | Sanity | WordPress |
|---|---|---|---|---|---|---|
| **Framework Foundation** | TanStack Start + TanStack Router | Next.js (`/app`) | Astro | Astro | Framework-agnostic (Studio in React) | PHP monolith |
| **Schema Definition** | TypeScript (`defineCms`) → Zod schemas | TypeScript config files | JSON / TypeScript seed & SQL | Content Collections (Zod + frontmatter) | TypeScript / JS schema objects | PHP / MySQL post types + plugins (ACF) |
| **Rich Text Storage** | Markdown + typed `blocks` array | Lexical JSON AST | Portable Text JSON AST | `.md` / `.mdx` files on disk | Portable Text JSON AST | HTML + Gutenberg `<!-- wp:* -->` comments |
| **Routes Shipped from Package** | Yes (`routesDirectory` points to `@tanstack/cms-core`) | Installs route files into Next.js `/app/(payload)` | Astro integration routes | Astro route integration | Studio mounted at route | Built-in PHP routing |
| **On-Page Visual + AI Editing** | Built-in (`Ctrl`/`⌥` + click any block/field, inline + AI) | Live Preview (iframe) + separate admin forms | Admin UI forms | Static files (edit in IDE) | Presentation tool (visual editing) | Gutenberg block editor |
| **Conversational Content Agent** | Built-in (`/agent` via `@tanstack/ai`) | Custom / plugin | External via MCP | None | AI Assist (field-level) | Third-party plugins |
| **HTTP MCP Server** | Built-in (`/api/mcp` via `@tanstack/ai-mcp`) | Community / custom | Built-in MCP server | None | Official MCP server | Community plugins |
| **In-Page Browser WebMCP** | Built-in (`WebMcpBadge` via MCP-B) | None | None | None | None | None |
| **Unified AI Review Queue** | Every agent write (`content-agent`, `mcp`, `webmcp`) stages to `/review` with diff + audit trail | Drafts; enterprise workflows gated | Drafts / status flag | Git PRs | Releases / drafts | Post statuses / revisions |
| **Built-in AI Image Gen & In-Place Edit** | Gemini 3.1 Flash Image ("Nano Banana") via `@tanstack/ai-gemini` | None built-in | None built-in | None | None built-in | Third-party plugins |
| **Migration Path to TanStack CMS** | Native | `payload-to-tanstack-cms` skill (REST + Lexical → MD) | `emdash-to-tanstack-cms` skill (`seed.json` + Portable Text → MD) | `astro-starlight-to-tanstack-cms` skill (disk `.md`/`.mdx` → MD) | Custom Portable Text walker | `wordpress-to-tanstack-cms` skill (WXR + Gutenberg/HTML → MD) |

## Where TanStack CMS Excels

### 1. Schema-as-Code *and* On-Page Visual + AI Editing

In most code-first CMSs, TypeScript schemas generate an admin form in a separate `/admin` route, leaving non-technical editors to guess how form fields map to the rendered page.

In TanStack CMS, one `defineCms({ collections, blockTypes })` declaration drives both the `/edit/$collection/$id` admin form *and* the live rendered page (`/p/$id`, `/post/$id`). Administrators hold `Ctrl` or `⌥ Option` and click any heading, Markdown section, image, or block directly on the page to edit inline or ask the AI assistant to rewrite that single object in place.

### 2. Define Operations Once, Expose to Every Agent

Instead of maintaining separate tool definitions for an internal chatbot, an HTTP MCP server, and browser extensions, TanStack CMS declares its operations once in client-safe `opSchemas` (`packages/core/src/ops.ts`):

- **In-app agent (`/agent`)**: `cmsTools('content-agent')` wraps `opSchemas` in `@tanstack/ai` `toolDefinition().server()` tools for `chat()`.
- **HTTP MCP (`/api/mcp`)**: `cmsMcp` passes `cmsTools('mcp')` to `createMCPServer()` from `@tanstack/ai-mcp/server`.
- **Browser WebMCP (`WebMcpBadge`)**: registers `opSchemas` on a browser `TabServerTransport` (`@mcp-b/transports`) backed by `/api/cms` (`actor: 'webmcp'`).

Add an operation to `opSchemas` and handle it in `runOp()`, and all three agent surfaces gain the tool immediately.

### 3. Governance for AI Work by Default

Generating drafts with an LLM is easy; trusting an agent not to overwrite production copy is the bottleneck.

TanStack CMS enforces governance at the store boundary:

- Human saves in the inline editor or on-page editor call `commitDocument()`, updating `store.documents` directly.
- Agent tool calls (`create_document`, `update_document`) call `stageWrite()`, creating a `Pending` record with `before`, `after`, `actor`, and `instruction`.
- Nothing proposed by an agent touches `store.documents` until an administrator clicks **Approve & publish** in `/review`, which commits the document and records an immutable `AuditEntry`.

### 4. Routes Served Directly from `@tanstack/cms-core`

Consuming apps do not scaffold dozens of route files into their repository. By pointing TanStack Start's `routesDirectory` at `node_modules/@tanstack/cms-core/src/routes`, your app stays a thin consumer containing only:

- `src/cms.config.ts` (your collections, blocks, seed, theme, and auth)
- `src/router.tsx` (imports `./cms.config` and constructs the router)
- `vite.config.ts`

Upgrading `@tanstack/cms-core` upgrades every public, admin, and API route across all consuming apps automatically.

### 5. Skills-Based Escape Hatches from Incumbent CMSs

Every major CMS stores rich text differently:

- **Payload v3** uses **Lexical** JSON editor state over a REST API.
- **EmDash** uses **Portable Text** JSON in `seed/seed.json`.
- **Astro Starlight** uses **Markdown / MDX** files with YAML frontmatter on disk.
- **WordPress** uses **Gutenberg block comments + HTML** inside a **WXR XML** export.

TanStack CMS includes four tested migration skills (`.claude/skills/*-to-tanstack-cms`) paired with zero-dependency converter scripts (`lexical-to-markdown.mjs`, `portable-text-to-markdown.mjs`, `mdx-to-markdown.mjs`, `html-to-markdown.mjs` + `parse-wxr.mjs`) and four side-by-side `examples/*-before` and `examples/*-after` reference apps.

## Honest Trade-Offs & Current POC Scope

TanStack CMS is currently a proof-of-concept monorepo (`@tanstack/cms-core@0.1.0`). Several production table-stakes features are deliberately out of scope in the current code:

- **Storage backend**: `packages/core/src/server/store.ts` persists to a single JSON file (`.data/cms.json`) with atomic `.tmp` rename rather than SQLite/libsql. Swapping `store.ts` for SQLite/libsql (or Turso) is the intended production path.
- **Rich-text conversion is lossy by design**: Lexical, Portable Text, MDX, and Gutenberg HTML are richer trees than GitHub-Flavored Markdown. Standard headings, formatting, lists, quotes, code blocks, links, and images convert cleanly; custom inline components, tables, or layout columns flatten to text and are flagged in each migration's `MIGRATION.md` gap report.
- **Field types**: The POC schema system supports six field types (`text`, `textarea`, `number`, `boolean`, `image`, `blocks`). Relational references, taxonomies, multi-select enums, and date pickers are not yet modeled in `FieldType`.
- **Revisions, scheduling, and i18n**: The store tracks current published/draft documents, pending agent writes, and an approval audit log, but does not yet store historical human revision trees, scheduled publish timestamps, or multi-locale document variants.

## Next Steps

- [Migration Overview](../migration/overview) - See how the four CMS migrations work
- [Collections & Fields](../schema/collections-and-fields) - Explore the schema-as-code system
- [Routes in a Package](../architecture/routes-in-a-package) - Learn how `@tanstack/cms-core` shares its route tree
