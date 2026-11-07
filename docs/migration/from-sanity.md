---
title: From Sanity
id: from-sanity
order: 6
description: "Migrate a Sanity Studio and Content Lake project to TanStack CMS: architectural differences, the schema mapping, converting Portable Text from an NDJSON dataset export, loading content with tanstack-cms import, verification, and the remaining gaps."
keywords:
  - tanstack cms
  - sanity migration
  - portable text to markdown
  - groq migration
  - sanity vs tanstack cms
---

This guide ports a **Sanity** project (Sanity Studio + hosted Content Lake) onto TanStack CMS (`@tanstack/cms-core`, `@tanstack/cms-api`, and `@tanstack/cms-ui-react`).

There is no dedicated Sanity skill or worked example. Sanity stores rich text as Portable Text, the same format as EmDash, so this guide reuses the EmDash skill's converter:

- **Portable Text converter**: [`.claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs)
- **Closest worked example**: [From EmDash](./from-emdash) and [`examples/emdash-after`](https://github.com/TanStack/tanstack-cms/blob/main/examples/emdash-after), including its parity test

## Architectural Differences

Both define schemas in TypeScript. They differ in who hosts the data, how it's queried, and how rich text is stored:

| Layer | Sanity | TanStack CMS |
|---|---|---|
| **Storage** | Hosted Content Lake | Self-hosted `StorageAdapter`: embedded Postgres (PGlite) by default, `createPostgresStorage()` for production |
| **Querying** | GROQ (or GraphQL) + `sanity typegen` | `listAs`/`getAs` on the server, the REST API (`/api/cms/v1`, OpenAPI 3.1), and the typed `@tanstack/cms-client`; types flow from `defineCms()` through `Register` |
| **Studio** | A separate React app at `/studio` or hosted | Admin and public routes from `@tanstack/cms-ui-react`, mounted with `createRoutes(definition)` |
| **Rich text** | Portable Text | GitHub-Flavored Markdown plus typed blocks |
| **Visual editing** | Presentation tool with stega-encoded strings | On-page editing of the rendered blocks and fields |
| **Images** | Image CDN with `asset._ref` and URL transforms | A media library (local or `createS3Media()`) with `?w=` / `format=` transforms on `/api/media/<id>` |
| **Drafts & releases** | `drafts.` documents, Content Releases | Drafts on published documents, revisions, `publishAt`/`unpublishAt`, and a review queue that covers agent writes |

## Pros & Cons of Migrating

### Pros

- **Own the database.** No per-seat or API bandwidth pricing; embedded Postgres (PGlite) or a Postgres server runs wherever Node runs.
- **No GROQ or stega.** Plain TypeScript server functions and Markdown.
- **Same rich-text model.** The Portable Text converter is shared with the EmDash migration.
- **Governed agents.** MCP, WebMCP, and the in-app agent stage their writes in `/review`.

### Cons & Tradeoffs

- **No GROQ projections or reverse references.** Use `relation` fields, which `getAs` and `listAs` populate by default, and `listAs(ctx, { where })` for reverse lookups.
- **No real-time multiplayer editing.** Saves use optimistic concurrency (`expectedRevision`) and revisions.
- **No hotspot/crop.** Image transforms resize and re-encode, but don't crop to a focal point.
- **Studio customizations don't transfer.** Custom inputs and desk structure need rebuilding or dropping.

## The 1.0 Mapping

| Sanity | Core `type` | Notes |
|---|---|---|
| `defineType({ type: 'document' })` | A collection | `page` (with `blocks`) and `post` match the built-in routes |
| singleton documents | `isSingleton: true` | Read with `readSingletonAs(ctx, name)` |
| `string`, `text`, `number`, `boolean` | `text`, `textarea`, `number`, `boolean` | `validation: Rule.required()` → `required: true` |
| `string` with `options.list` | `select` | |
| `array` of `string` with `options.list` | `multiselect` | |
| `slug` | `slug` (store `slug.current`) | Validated kebab-case; `options.source` → `from` |
| `url`, `email` | `url`, `email` | |
| `date`, `datetime` | `date`, `datetime` | |
| `image` | `image` | Store the asset URL |
| `reference` / `array` of `reference` | `relation` / `relation` with `many: true` | Single target collection |
| `object` | `group` with `fields` | Or `json` |
| `array` of objects | `array` with `fields` | |
| `array` of `block` (Portable Text) | `richtext`/`markdown`, or `blocks` | `portableTextToMarkdown` / `portableTextToBlocks` |
| `geopoint` | `json` or a `group` of numbers | |
| `drafts.<id>` | `published: false` | See below |
| `language` (document i18n) | `locale` + `translationOf` | System fields on every document |

## 1. Export the Dataset and Build a CMS Export

```bash
npx sanity dataset export production production.tar.gz
tar -xzf production.tar.gz   # data.ndjson + images/
```

Then convert `data.ndjson` into a CMS export (`format: 'tanstack-cms-export'`, `version: 1`). A starting point for `scripts/migrate-sanity.mjs`, with the converter copied next to it:

```js
import { readFileSync, writeFileSync } from 'node:fs'
import { portableTextToMarkdown } from './portable-text-to-markdown.mjs'

const rows = readFileSync('data.ndjson', 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))

const assetUrl = new Map(
  rows.filter((r) => r._type === 'sanity.imageAsset').map((a) => [a._id, a.url]),
)
// A published document and its `drafts.` copy share an id; prefer the published one.
const byId = new Map()
for (const doc of rows) {
  const isDraft = doc._id.startsWith('drafts.')
  const id = doc._id.replace(/^drafts\./, '')
  if (isDraft && byId.has(id)) continue
  byId.set(id, { doc, published: !isDraft })
}

const documents = []
for (const { doc, published } of byId.values()) {
  if (doc._type !== 'post') continue
  const id = doc.slug?.current ?? doc._id.replace(/^drafts\./, '')
  documents.push({
    collection: 'post',
    id,
    doc: {
      title: doc.title ?? '',
      slug: id,
      excerpt: doc.excerpt ?? '',
      hero: assetUrl.get(doc.mainImage?.asset?._ref) ?? '',
      body: portableTextToMarkdown(doc.body ?? []),
      published,
    },
  })
}

writeFileSync(
  'cms-export.json',
  JSON.stringify(
    { format: 'tanstack-cms-export', version: 1, exportedAt: new Date().toISOString(), documents },
    null,
    2,
  ),
)
```

Add a branch per document type. Convert `reference` fields by mapping `_ref` to the target document's id, and resolve internal-link `markDefs` to the new URLs before converting. `portableTextToBlocks()` returns typed blocks (`richText`, `image`, `code`, `callout`, `columns`, `embed`, `cta`) for `blocks` fields; declare a block type for each one you keep.

Load it:

```bash
npx tanstack-cms import cms-export.json
```

`tanstack-cms import` writes the documents with a revision each; `--mode replace --yes` makes re-runs exact. Imports skip hooks and validation, so validate first (below). For small sites or fixtures, write the same documents to `src/seed-data.ts` and pass `defineCms({ seed: { documents } })` instead.

## 2. Configure `cms.config.ts`

```typescript validate=type
import { defineCms, defineCollection } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      imageField: 'hero',
      summaryField: 'excerpt',
      bodyField: 'body',
      path: (_doc, id) => `/post/${id}`,
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title', unique: true },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'hero', label: 'Main image', type: 'image' },
        { name: 'author', label: 'Author', type: 'relation', collection: 'author' },
        {
          name: 'categories',
          label: 'Categories',
          type: 'multiselect',
          options: ['engineering', 'design', 'announcements'],
        },
        { name: 'body', label: 'Body', type: 'richtext' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
    defineCollection({
      name: 'author',
      label: 'Authors',
      titleField: 'name',
      fields: [
        { name: 'name', label: 'Name', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'name', unique: true },
      ],
    }),
  ],
  blockTypes: [],
})
```

## 3. Verify

Copy the parity test from [`examples/emdash-after/src/migration.test.ts`](https://github.com/TanStack/tanstack-cms/blob/main/examples/emdash-after/src/migration.test.ts) and adapt its expected counts to your dataset (count each `_type`, and the documents whose only copy is a draft). It checks that every document passes `schemaFor(collection)` from `@tanstack/cms-core`, that `importContent()` loads them into a temp store, and that `populate: true` resolves relations. Then run the app and compare `total` from `POST /api/cms/v1/ops/listDocumentSummaries` with `count(*[_type == "post"])` in GROQ.

## Remaining Gaps

- **Frontend queries**: replace `client.fetch(groq)` with server functions using `getAs` and `listAs`, or with `@tanstack/cms-client` (`client.get` and `client.list`).
- **Image assets**: upload the files from `images/` into the media library and rewrite URLs to `/api/media/<id>`; hotspot and crop data is lost.
- **Pending drafts on published documents**: the sketch above keeps the published version; import pending drafts separately if you need them.
- **Polymorphic references** (`to: [a, b]`): split per target collection.
- **Custom Portable Text types and annotations** beyond the converter's set.
- **Studio customizations**: custom inputs, desk structure, document actions, and plugins.
- **Content Releases, real-time collaboration, and webhooks with GROQ filters**: TanStack CMS has `publishAt` scheduling and webhooks filtered by collection and event.
- **Users and roles**: configure `auth.getUser` and roles.

## Next Steps

- [Migration overview](./overview)
- [From EmDash](./from-emdash)
- [Collections and fields](../schema/collections-and-fields)
- [Production deployment](../deployment/production)
