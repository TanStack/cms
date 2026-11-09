---
title: Overview
id: overview
order: 1
description: "TanStack CMS is an agent-native, schema-as-code CMS built on TanStack Start, TanStack DB, and TanStack AI where developers, editors, and AI agents share one content model and one review queue."
keywords:
  - tanstack cms
  - "@tanstack/cms-core"
  - agent-native cms
  - tanstack start
  - tanstack db
  - tanstack ai
  - mcp
  - webmcp
  - schema as code
  - headless cms
---

TanStack CMS is an agent-native CMS for TanStack Start apps. Developers, editors, and AI agents work on the same schema-driven content model, with role-based access control, drafts and revisions, and one human review queue that every agent write passes through.

![The TanStack CMS dashboard showing per-collection counts, the review queue, and recent activity](../images/admin-dashboard.png)

It's built on two TanStack libraries. [TanStack Start](https://tanstack.com/start) is the runtime: the admin, public pages, and API are Start routes mounted from a package, and every operation is a Start server function. [TanStack DB](https://tanstack.com/db) is the data layer for your app's UI: any CMS collection can be a live, writable TanStack DB collection, queried and joined with your other data. See [Data Layer with TanStack DB](../architecture/data-layer).

Build a blog and page CMS from one config file in [Build a Blog & Page CMS](../tutorials/blog-cms).

Edit blocks in place with `Ctrl` / `Option` + click and generate images with an AI image model in [On-Page AI Editing & Images](../tutorials/on-page-ai-editing).

Connect Claude Desktop over HTTP MCP or an in-browser agent over WebMCP in [Connect MCP & WebMCP Agents](../tutorials/mcp-and-webmcp).

Port an existing Payload, Astro Starlight, EmDash, or WordPress project with a migration skill in [Migration Overview](../migration/overview).

## The admin UI

The admin mounts into your Start app from `@tanstack/cms-ui-react` and is generated from your schema. Nothing below is bespoke to one app: the same screens appear for any `defineCms` config.

The content list spans every collection with search, status filters, and per-collection create. The block editor keeps the editorial workflow in the sidebar: revisions and restore, scheduled publish and unpublish, assignment, inline comments, and SEO.

| Content | Block editor |
| --- | --- |
| [![Content list across every collection](../images/admin-content.png)](../images/admin-content.png) | [![The block editor with workflow sidebar](../images/admin-editor.png)](../images/admin-editor.png) |

Every agent write, and every save by a user without publish rights, stages into the review queue with a field-by-field diff above a full audit trail. The media library and profile screen round out the shell.

| Review queue | Media library | Profile |
| --- | --- | --- |
| [![The review queue and audit trail](../images/admin-review.png)](../images/admin-review.png) | [![The media library](../images/admin-media.png)](../images/admin-media.png) | [![The profile screen with role and permissions](../images/admin-profile.png)](../images/admin-profile.png) |

## Key Features

- **Schema-as-Code** - One collection and block definition drives validation, admin forms, the block editor, the public renderer, the HTTP API, and agent tool schemas. Twenty field types, including `relation`, `slug`, `group`, `array`, and `richtext`.
- **Routes in a Package** - `@tanstack/cms-ui-react` ships the admin UI and the TanStack Start route set; a consumer app supplies `cms.config.ts`, two Vite plugins, and one router import.
- **Roles & Access Control** - Built-in `viewer`, `author`, `editor`, and `admin` roles, custom roles, per-collection and per-field access rules, and scoped API keys. Secure by default: without `auth`, admin access only works in development.
- **Editorial Workflow** - Drafts on published documents, revisions with restore, scheduled publish/unpublish, optimistic concurrency, referential integrity, and bulk actions.
- **Human-in-the-Loop Governance** - Every agent write, and every save by a user without publish rights, stages into `/review` with a field-by-field diff and an audit trail.
- **Three Agent Surfaces, One Registry** - Content operations are defined once and exposed to the in-app content agent (`/agent`), a Streamable HTTP MCP server (`/api/mcp`), and in-page WebMCP (`unstable_WebMcpBadge`).
- **Opt-In AI** - Bring any `@tanstack/ai` text and image adapters through `defineCms({ ai })`. Without them, AI controls are hidden and the CMS works as a conventional editor.
- **Pluggable Storage & Media** - embedded Postgres (PGlite) by default, Postgres server via `@tanstack/cms-store-postgres` for production; local uploads by default, S3/R2/MinIO via `@tanstack/cms-media-s3`. Responsive image transforms with optional `sharp`.
- **SEO & Webhooks** - `seoField()`, `cmsHead()`, JSON-LD, generated `sitemap.xml` and `robots.txt`, a redirects collection, and signed webhooks on publish/unpublish/delete.
- **Versioned HTTP API & Typed Client** - `/api/cms/v1` with an OpenAPI 3.1 document, consumed by `@tanstack/cms-client` with types inferred from the server.
- **TanStack DB Collections** - `createCmsCollectionOptions()` from `@tanstack/cms-client/db` makes a CMS collection a live TanStack DB collection with optimistic writes that still pass validation, revisions, and review. `loadMarkdownDir()` from `@tanstack/cms-api/markdown` loads markdown files into documents for a TanStack DB query collection.
- **CLI** - `tanstack-cms init`, `migrate`, `seed`, `export`, `import`, and `backup`.
- **Skills-Based Migrations** - Claude Code skills port schemas and content from Payload v3, Astro Starlight, EmDash, and WordPress.

## One Config File Per App

A consuming TanStack Start application does not copy admin components or route files into its own `src/`. It registers its content model once with `defineCms()`, mounts the CMS routes with `createRoutes(definition)` in `vite.config.ts`, and imports the config from its router:

```ts validate=type
import { defineBlock, defineCms, defineCollection } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      path: (_doc, id) => `/p/${id}`,
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        { name: 'blocks', label: 'Content', type: 'blocks' },
      ],
    }),
  ],
  blockTypes: [
    defineBlock({
      type: 'hero',
      label: 'Hero',
      fields: [
        { name: 'heading', label: 'Heading', type: 'text' },
        { name: 'subheading', label: 'Subheading', type: 'text' },
        { name: 'image', label: 'Background image', type: 'image' },
      ],
    }),
    defineBlock({
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
    }),
  ],
  auth: createMockAuth(),
})
```

Registering the config's type once makes document types, the typed client, and admin paths flow through the rest of your app:

```ts
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

From that single declaration, TanStack CMS derives:

1. **Runtime Zod schemas & TypeScript types** (`schemaFor`, `scalarSchemaFor`, `blocksSchema`, `InferDoc`, `RegisteredDoc<'page'>`)
2. **Public routes** (`/`, `/p/$id`, `/post/$id`, `/sitemap.xml`, `/robots.txt`, and a catch-all that follows redirects) with SEO metadata and on-page editing for users who can write content
3. **Admin routes** (`/content`, `/edit/$collection/$id`, `/agent`, `/review`, `/settings`), optionally under a prefix such as `/admin`
4. **API routes** (`/api/cms/v1/*`, `/api/cms`, `/api/mcp`, `/api/media`, `/api/media/$name`)

## Packages & Entry Points

TanStack CMS is split into packages so browser bundles never pull in server code and you only install the adapters you use.

### `@tanstack/cms-core`

The framework-agnostic engine. No React, no TanStack Start.

- `@tanstack/cms-core` (client-safe): `defineCms`, `defineCollection`, `defineBlock`, schema utilities, `seoField`, `redirectsCollection`, `cmsHead`, theme helpers, roles and permissions (`ROLE_PERMISSIONS`, `hasPermission`), structured errors (`CmsError`, `CMS_ERROR_CODES`), and the `opSchemas` agent tool registry.
- `@tanstack/cms-core/server` (server-only): the content store and query engine, the review queue and workflow, auth guards (`resolveSession`, `requirePermission`, `assertCollectionAccess`), API keys, media, SEO, webhooks, and import/export.
- `@tanstack/cms-core/storage`: the `StorageAdapter` contract and conformance suite for custom stores, plus markdown content helpers (`parseFrontmatter`, `parseMarkdownFile`).
- `@tanstack/cms-core/media`: `createLocalMedia()` (the default) and the `MediaAdapter` types.

### `@tanstack/cms-api`

The operations registry (`ops`, `invokeOp`), the MCP server (`cmsMcp`), and AI capability resolution. `@tanstack/cms-api/start` exposes one TanStack Start server function per operation; `@tanstack/cms-api/http` exposes `createCmsApiHandler()`, a `(Request) => Response` handler you can mount in any WinterTC-compatible server.

### `@tanstack/cms-ui-react`

The React admin and public UI: `AdminShell`, `MarkdownEditor`, `MediaImg`, auth bindings (`CmsAuthProvider`, `useCmsAuth`, `useCan`, `createMockAuth`), and `unstable_WebMcpBadge` from `@tanstack/cms-ui-react`; public site shells (`SiteShell`, `DocsLayout`), block renderers (`BlocksView`, `BlockView`), and the on-page editors (`InteractiveDocument`, `InteractivePageContent`, `InteractivePostContent`, plus their `unstable_*` aliases) from `@tanstack/cms-ui-react/site`. Mount its routes with `createRoutes(definition)` from `@tanstack/cms-ui-react/virtual-routes`, and add the `tanstackCms()` Vite plugin from `@tanstack/cms-ui-react/vite`.

### Optional packages

- `@tanstack/cms-client` - `createCmsClient({ baseUrl })`, a typed client for the HTTP API, plus TanStack DB bindings (`@tanstack/cms-client/db`).
- `@tanstack/cms-store-postgres` - `createPostgresStorage({ connectionString })` for a Postgres server (self-hosted or Neon), and `createPgliteStorage({ dataDir })` from `@tanstack/cms-store-postgres/pglite` for embedded Postgres in development (the default).
- `@tanstack/cms-media-s3` - `createS3Media({ bucket, ... })` for S3, Cloudflare R2, MinIO, or Backblaze B2.
- `@tanstack/cms-cli` - the `tanstack-cms` command (`init`, `migrate`, `seed`, `export`, `import`, `backup`).
- `@tanstack/cms-ui-dom` (experimental) - Svelte 5 bindings, block renderers, and layout shells (0.x, outside the 1.0 semver guarantee).

## Built on TanStack AI

TanStack CMS uses TanStack AI primitives across its authoring and agent surfaces, but ships no AI provider of its own. You choose the models:

- **`@tanstack/ai`** - `chat()` with `outputSchema` for structured field and block rewrites, `toolDefinition()` for CMS operations, `maxIterations()` for the multi-step content agent, and `generateImage()` for media generation.
- **Your adapters** - Pass factories to `defineCms({ ai: { textAdapter, imageAdapter } })`, for example `anthropicText('claude-sonnet-4-6')` from `@tanstack/ai-anthropic` and `geminiImage('gemini-3.1-flash-image')` from `@tanstack/ai-gemini`. API keys such as `ANTHROPIC_API_KEY` are read by your own factory, not by the CMS.
- **`@tanstack/ai-mcp`** - `createMCPServer()` serves the CMS tools over Streamable HTTP at `/api/mcp`.
- **`@mcp-b/transports`** - `TabServerTransport` exposes the same tools to in-browser agents over `postMessage`.

## Next Steps

- [Quick Start](./quick-start) - Add TanStack CMS to a TanStack Start app
- [The Core API, by Task](./core-api-tour) - The cookbook tour: for each job (model, mount, read, write, render, customize, react, authenticate, connect agents, search), the API you reach for and the seam it exercises
- [Collections & Fields](../schema/collections-and-fields) - Model your collections, singletons, relations, and field types
- [Building Pages & Custom Routes](../schema/building-pages) - Build custom TanStack Router routes with `BlocksView`, `cmsHead`, and server loaders
- [Authentication & Authorization](../architecture/authentication) - Plug in real auth, roles, and API keys
- [Review Queue & Governance](../agents/review-queue) - Understand how agent writes are staged and approved
- [Agent Skills (Migrations)](./agent-skills) - Port a Payload, Starlight, EmDash, or WordPress site
- [API Reference](../api/cms-core) - Explore the full `@tanstack/cms-core` API
