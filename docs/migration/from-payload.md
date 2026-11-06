---
title: From Payload CMS
id: from-payload
order: 2
description: "Migrate a Payload CMS v3 application to TanStack CMS: architectural differences, the collection, field, access, and hook mapping, Lexical rich text to Markdown, loading content with tanstack-cms import, parity tests, and the remaining gaps."
keywords:
  - tanstack cms
  - payload cms migration
  - payload v3
  - lexical to markdown
  - payload-to-tanstack-cms
  - payload vs tanstack cms
---

This guide ports a **Payload CMS v3** project onto TanStack CMS (`@tanstack/cms-core`, `@tanstack/cms-api`, and `@tanstack/cms-ui-react`).

- **Agent skill**: [`.claude/skills/payload-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/payload-to-tanstack-cms/SKILL.md)
- **Worked example**: [`examples/payload-before`](https://github.com/TanStack/tanstack-cms/blob/main/examples/payload-before) (`:3010`) → [`examples/payload-after`](https://github.com/TanStack/tanstack-cms/blob/main/examples/payload-after) (`:3011`), with its [`MIGRATION.md`](https://github.com/TanStack/tanstack-cms/blob/main/examples/payload-after/MIGRATION.md) and parity test `src/migration.test.ts`

## Architectural Differences

Payload v3 and TanStack CMS are both **code-first TypeScript CMSs** with schema in config, so most of a Payload config maps field-for-field. The differences are in where things run and how content is stored:

| Layer | Payload CMS (v3) | TanStack CMS |
|---|---|---|
| **Framework & routing** | Next.js App Router; admin route files live in your app (`src/app/(payload)/...`) | TanStack Start; the admin, public, and API routes come from `@tanstack/cms-ui-react` through `createRoutes(definition)`, and you can replace or drop any of them |
| **Database** | Adapters for Postgres, MongoDB, or SQLite (Drizzle) plus migration files | A `StorageAdapter`: `createSqliteStorage()` (`node:sqlite`) by default, `createLibsqlStorage()` for Turso/libSQL; versioned migrations run automatically |
| **Schema** | Collection and global config objects + `payload generate:types` | `defineCms({ collections, blockTypes })` drives validation, admin forms, the renderer, the HTTP API, and MCP tools; types flow through the `Register` interface |
| **Rich text** | Lexical JSON editor state | GitHub-Flavored Markdown in `markdown`/`richtext` fields, plus typed `blocks` |
| **Media** | An `upload` collection referenced by id | A media library (local or `createS3Media()`) and URL-valued `image` fields (`/api/media/<id>`) with responsive transforms |
| **Access** | Access functions per collection and field, which may return `Where` queries | Role permissions (`viewer`, `author`, `editor`, `admin`, or custom) narrowed by per-collection and per-field rules that return booleans |
| **Editorial workflow** | Versions and drafts per collection | Built-in drafts, revisions, scheduling, and a review queue (`/review`) for authors and every agent write |
| **API** | REST, GraphQL, and the Local API | Versioned REST (`/api/cms/v1`, OpenAPI 3.1), a typed client (`@tanstack/cms-client`), MCP (`/api/mcp`), and server functions in `@tanstack/cms-core/server` |

## Pros & Cons of Migrating

### Pros

- **No Next.js coupling.** The CMS runs inside a Vite + TanStack Start app, and upgrading the packages upgrades the admin, editor, and API.
- **Familiar schema.** Field types, `required`, `unique`, `index`, `defaultValue`, `validate`, field access, collection access, and hooks all have direct equivalents.
- **Editorial workflow included.** Drafts, revisions, scheduled publishing, a review queue, redirects, a sitemap, and webhooks ship in the core.
- **Readable content.** Lexical JSON becomes Markdown and typed blocks that people and agents can read and diff.

### Cons & Tradeoffs

- **No GraphQL and no deep `depth` joins.** Relations are ids resolved one level with `populate: true` / `populateRelations`.
- **Field-level localization.** TanStack CMS localizes whole documents (`locale`, `translationOf`), not individual fields.
- **Access rules return booleans.** Payload access functions that return `Where` queries need rewriting, and rules can only narrow a role's permissions.
- **Custom admin components don't carry over automatically.** Rebuild custom field inputs in your renderers module (`defineRenderers({ inputs, fieldTypes })`, see [Custom inputs and cells](../schema/collections-and-fields#custom-inputs-and-cells)), and custom admin views or hooks with routes or `definePlugin({ definition, runtime })`.
- **Fewer databases.** Postgres and MongoDB adapters have no built-in equivalent.

## The 1.0 Mapping

### Collections

| Payload | TanStack CMS | Notes |
|---|---|---|
| `slug` | collection `name` | Singular `page`/`post` match the built-in `/p/$id` and `/post/$id` routes |
| `admin.useAsTitle` | `titleField` | |
| `admin.defaultColumns` | `admin.columns` | Scalar fields after the title column |
| `defaultSort: '-field'` | `admin.defaultSort: { field, dir: 'desc' }` | |
| `access.{read,create,update,delete}` | `access.{read,create,update,delete}` (+ `publish`, `write`) | Role arrays or `({ session, doc }) => boolean` |
| `hooks.beforeValidate` / `beforeChange` / `beforeDelete` / `afterRead` | `hooks.preValidate` / `postValidate` / `preDelete` / `postRead` | |
| `hooks.afterChange` / `afterDelete` | `defineEventHandler` on `document.created` / `document.updated` / `document.deleted` | Post-commit work is an event, not a hook |
| `versions.drafts` | Built in | Saving a published doc stores a draft; `_status` → `published` |
| `schedulePublish` | `publishAt` / `unpublishAt` | System fields on every document |
| `upload: true` collection | Media library + `image` fields | Not a content collection |
| `auth: true` collection | `defineCms({ auth: { getUser } })` + roles | Users live in your identity provider |
| globals | `isSingleton: true` collection (`readSingletonAs(ctx, name)`) or `theme` | |
| (public URL) | `path: (doc, id) => string` | Feeds the sitemap and "View" links |
| `plugin-seo` / `plugin-redirects` / `plugin-search` | `seoField()` / `redirectsCollection()` / built-in full-text search | |
| `storage-s3` / `db-sqlite` | `createS3Media()` / `createSqliteStorage()` or `createLibsqlStorage()` | |

### Field Types

| Payload field | Core `type` | Notes |
|---|---|---|
| `text`, `textarea`, `email`, `number`, `checkbox` | `text`, `textarea`, `email`, `number`, `boolean` | |
| `select`, `radio` | `select` with `options` | |
| `select` with `hasMany` | `multiselect` | |
| `date` | `datetime` or `date` | |
| `json`, `code` | `json`, `textarea` | |
| `point` | `json` or a `group` of numbers | No geo queries |
| `upload` | `image` | Stores the media URL |
| `relationship` | `relation` (`collection`, `many`) | Stores ids |
| polymorphic `relationship` | Split per target, or `json` | Gap |
| `richText` (flat) | `richtext` or `markdown` | Lexical → Markdown |
| `richText` (in a block) | `richText` block, `markdown` field | |
| `blocks` | `blocks` | One `defineBlock` per `blockType` |
| `group`, `array` | `group`, `array` | `minRows`/`maxRows` → `min`/`max` |
| `tabs`, `row`, `collapsible` | Flatten (named tabs → `group`) | Layout only |
| `join`, `ui` | — | `join` becomes a `queryDocumentsAs(ctx, { where })` call |

Field options carry over by name: `required`, `unique`, `index`, `defaultValue`, `admin.description` → `description`, length and row limits → `min`/`max`, `validate` → `validate(value, { doc, id, collection })` (or a Standard Schema), field `access.read` → `access.read`, and field `access.create`/`update` → `access.write`.

### Access & Hooks

- `({ req: { user } }) => Boolean(user)` becomes `({ session }) => session.isAuthenticated`; a role check becomes a role array such as `['editor', 'admin']`.
- Published documents are always publicly readable, so Payload's common `read: () => true` needs no rule. `access.read` governs drafts and admin reads.
- Public writes (form submissions) belong in an app server function that calls `commitDocument` from `@tanstack/cms-core/server`.
- Hook arguments change from `{ data, originalDoc, req, operation }` to `{ doc, id, operation, actor }`. Return the transformed doc from `preValidate` / `postValidate` hooks and throw to abort. Replace `req.payload.find()` with `queryDocumentsAs(ctx, …)` or `readDocumentAs(ctx, …)`. Fan-out hooks (cache purges, search sync) often become `defineCms({ webhooks })`.

### Blocks (`pages.layout` → `page.blocks`)

| Payload block | Core block | Fields |
|---|---|---|
| `hero` | `hero` | `heading` (required), `subheading`, `image` |
| `richText` | `richText` | Lexical `content` → `markdown` |
| `image` / `mediaBlock` | `image` | `image`, `caption` |
| `cta` | `cta` | `heading`, `label`, `href` |
| `banner` / `callout` | `callout` | `tone`, `title`, `markdown` |
| `code` | `code` | `language`, `filename`, `code` |

The renderer in `@tanstack/cms-ui-react` has components for `hero`, `richText`, `image`, `cta`, `callout`, `code`, `columns`, and `embed`. Other block types render with a generic field renderer, or with a renderer from your renderers module (see [Custom block renderers](../schema/blocks-and-rendering#custom-block-renderers)).

## 1. Map the Schema

### Before (`payload-before/src/collections/Pages.ts`)

```typescript ignore
import type { CollectionConfig } from 'payload'

export const Pages: CollectionConfig = {
  slug: 'pages',
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'slug', 'published', 'updatedAt'],
  },
  access: { read: () => true },
  fields: [
    { name: 'title', type: 'text', required: true },
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      admin: { description: 'URL-safe path, e.g. /about' },
    },
    { name: 'hero', type: 'upload', relationTo: 'media' },
    { name: 'layout', type: 'blocks', blocks: [Hero, RichText, ImageBlock, CallToAction] },
    { name: 'published', type: 'checkbox', defaultValue: false },
  ],
}
```

### After (`src/cms.config.ts`)

```typescript validate=type
import { defineBlock, defineCms, defineCollection } from '@tanstack/cms-core'

export const cms = defineCms({
  admin: { basePath: '/admin' },
  collections: [
    defineCollection({
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      imageField: 'hero',
      path: (doc, id) => (doc.slug === '/' ? '/' : `/p/${id}`),
      admin: { columns: ['slug', 'published'] },
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        {
          name: 'slug',
          label: 'Slug',
          type: 'text',
          required: true,
          unique: true,
          description: 'URL-safe path, e.g. /about',
        },
        { name: 'hero', label: 'Featured image', type: 'image' },
        { name: 'blocks', label: 'Content', type: 'blocks' },
        { name: 'published', label: 'Published', type: 'boolean', defaultValue: false },
      ],
    }),
    defineCollection({
      name: 'post',
      label: 'Blog posts',
      titleField: 'title',
      summaryField: 'excerpt',
      bylineField: 'author',
      bodyField: 'body',
      path: (_doc, id) => `/post/${id}`,
      admin: { columns: ['author', 'published'] },
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'author', label: 'Author', type: 'text' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'body', label: 'Body', type: 'richtext' },
        { name: 'published', label: 'Published', type: 'boolean', defaultValue: false },
      ],
    }),
  ],
  blockTypes: [
    defineBlock({
      type: 'hero',
      label: 'Hero',
      fields: [
        { name: 'heading', label: 'Heading', type: 'text', required: true },
        { name: 'subheading', label: 'Subheading', type: 'text' },
        { name: 'image', label: 'Background image', type: 'image' },
      ],
    }),
    defineBlock({
      type: 'richText',
      label: 'Rich text',
      fields: [
        { name: 'markdown', label: 'Text (markdown)', type: 'markdown', required: true },
      ],
    }),
  ],
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

Set `admin: { basePath: '/admin' }` in `defineCmsDefinition()` so the admin stays at Payload's `/admin` URL, and mount the routes in `vite.config.ts` with `tanstackCms()` from `@tanstack/cms-ui-react/vite` and `createRoutes(definition)` from `@tanstack/cms-ui-react/virtual-routes`.

## 2. Convert Lexical and Load the Content

The skill's `scripts/lexical-to-markdown.mjs` exports `lexicalToMarkdown(state)` and `lexicalToBlocks(state)`:

- **Block nodes**: `paragraph`, `heading`, `quote`, `horizontalrule`, `list`/`listitem` (nested), `table` (GFM), `code` (fenced), `upload` (Markdown image or `image` block), and Payload block nodes (`banner`/`callout`, `code`, `mediaBlock`, `columns`, `cta`).
- **Inline nodes**: text format bitmasks (bold, italic, strikethrough, code), `linebreak`, `link`, and `autolink`.
- **Unknown nodes** degrade to their text and should be listed in the gap report.

With the Payload app running, copy the skill's `scripts/migrate-data.mjs` (edit its `CONFIG` block to match your collections), generate a CMS export, and import it:

```bash
node scripts/migrate-data.mjs http://localhost:3010 --export cms-export.json
npx tanstack-cms import cms-export.json
```

`tanstack-cms import` writes the documents into the configured storage with a revision each, and keeps the content out of the client bundle. `--mode skip-existing` only adds missing documents; `--mode replace --yes` makes re-runs exact. Imports are a restore path and skip hooks and validation, so run the parity test (below) first.

The migrator also writes `src/seed-data.ts`. Passing it as `defineCms({ seed: { documents: seedDocuments } })` loads it when the store is empty (or on `tanstack-cms seed --force`). That's how the worked example ships, so it runs with no setup, but the seed is part of `cms.config.ts`, which the router also loads in the browser — use import for real sites.

## 3. Verify

1. `pnpm --filter payload-after test:types` and `pnpm --filter payload-after build`.
2. `pnpm --filter payload-after test:lib` runs `src/migration.test.ts`. With a temp `dataDir`, it checks that every migrated document passes `schemaFor(collection)`, that the counts match the source (2 pages and 2 posts, 1 of each published, from `payload-before/src/seed.ts`), that titles, slugs, and Lexical-converted bodies survived, and that `seedContent()` and `importContent()` load documents the engine can query.
3. Live: compare `total` from `POST /api/cms/v1/ops/listDocumentSummaries` (`{"collection":"post","status":"all"}`) with Payload's REST `totalDocs`, then open `/admin/content`, `/p/<id>`, and `/sitemap.xml`.

## Remaining Gaps

- **Users and passwords**: identity moves to `auth.getUser`; password hashes and Payload API keys don't migrate. Mint new API keys in the admin Settings page.
- **Media bytes**: uploads migrate as Payload URLs until the files are uploaded into the media library and references rewritten to `/api/media/<id>`.
- **Field-level localization**: no per-field `localized`; use document translations.
- **Polymorphic relationships, `join` fields, and nested blocks inside blocks**: split, replace with queries, or flatten.
- **`Where`-returning access functions**: rewrite as boolean rules.
- **Unported hooks and endpoints**: `beforeOperation`, `afterOperation`, `afterError`, auth hooks, and custom `endpoints` (re-home as TanStack Start server routes).
- **GraphQL consumers**: move to the REST API or `@tanstack/cms-client`.
- **Custom admin components** (rebuild field inputs with `defineRenderers({ inputs, fieldTypes })`, or views with custom routes / `definePlugin()`) and **custom Lexical nodes** beyond the converter's set.
- **Postgres/MongoDB**: no built-in adapter; use SQLite, libSQL/Turso, or a custom `StorageAdapter`.

## Next Steps

- [Migration overview](./overview)
- [Collections and fields](../schema/collections-and-fields)
- [Authentication](../architecture/authentication)
- [Production deployment](../deployment/production)
