---
title: Collections & Fields
id: collections-and-fields
order: 1
description: "Define content collections and fields with defineCms(), defineCollection(), and the 20 built-in field types — validation, access control, lifecycle hooks, admin list columns, system metadata, and end-to-end types."
keywords:
  - tanstack cms
  - collections
  - fields
  - schema as code
  - defineCms
  - defineCollection
  - validate
  - hooks
  - RegisteredDoc
  - seoField
  - redirectsCollection
---

A TanStack CMS content model is plain TypeScript: collections and block types are lists of field descriptors passed to `defineCms()` from `@tanstack/cms-core`. Everything else is derived from those descriptors:

- **Validation** — a Zod schema per collection (`schemaFor`) plus server-side `validate`, `unique`, and access rules.
- **Admin forms** — one input per field at `/edit/$collection/$id`, plus list columns at `/content`.
- **Agent tools** — the content agent, the HTTP MCP server, and WebMCP describe collections from the same fields.
- **Static types** — `InferDoc`, `InferBlock`, and `RegisteredDoc` with no code generation.

The config lives in your app (by convention `src/cms.config.ts`) and is imported by the router module, so it runs on both the server and the client.

## Defining collections

```ts validate=type
import {
  defineBlock,
  defineCms,
  defineCollection,
  redirectsCollection,
  seoField,
} from '@tanstack/cms-core'

const settings = defineCollection({
  name: 'settings',
  label: 'Site settings',
  titleField: 'siteTitle',
  isSingleton: true,
  fields: [
    { name: 'siteTitle', label: 'Site title', type: 'text', required: true },
    { name: 'footerNote', label: 'Footer note', type: 'text' },
  ],
})

const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  path: (doc, id) => `/p/${typeof doc.slug === 'string' && doc.slug ? doc.slug : id}`,
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true, max: 120 },
    { name: 'slug', label: 'Slug', type: 'slug', unique: true, index: true },
    { name: 'hero', label: 'Featured image', type: 'image' },
    { name: 'blocks', label: 'Content', type: 'blocks' },
    seoField(),
  ],
})

const post = defineCollection({
  name: 'post',
  label: 'Blog posts',
  titleField: 'title',
  path: (_doc, id) => `/post/${id}`,
  admin: {
    columns: ['author', 'category'],
    defaultSort: { field: 'publishedDate', dir: 'desc' },
  },
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'author', label: 'Author', type: 'relation', collection: 'author' },
    {
      name: 'category',
      label: 'Category',
      type: 'select',
      options: [
        { value: 'engineering', label: 'Engineering' },
        { value: 'design', label: 'Design' },
      ],
    },
    { name: 'publishedDate', label: 'Published on', type: 'date', index: true },
    { name: 'excerpt', label: 'Excerpt', type: 'textarea', max: 300 },
    { name: 'body', label: 'Body', type: 'richtext' },
  ],
})

const author = defineCollection({
  name: 'author',
  label: 'Authors',
  titleField: 'name',
  fields: [
    { name: 'name', label: 'Name', type: 'text', required: true },
    { name: 'email', label: 'Email', type: 'email', unique: true },
    { name: 'website', label: 'Website', type: 'url' },
  ],
})

export const cms = defineCms({
  collections: { settings, page, post, author, redirect: redirectsCollection() },
  blockTypes: [
    defineBlock({
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text', type: 'markdown' }],
    }),
  ],
})
```

`defineCollection()` and `defineBlock()` are identity helpers with `const` type parameters: they keep literal field names, types, and `select` options so `InferDoc` and `InferBlock` produce precise types. `defineCms()` registers the config (read back with `getCmsConfig()`) and returns it unchanged.

## Collection options

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | Collection key. Must match its key in `collections`. |
| `label` | `string` | Plural label shown in the admin. |
| `titleField` | `string` | Field used as the document title in lists, search, and `cmsHead`. |
| `fields` | `Array<Field>` | Ordered field descriptors. |
| `path?` | `(doc, id) => string \| null` | Public URL of a document. Used by `/sitemap.xml` and "View" links; collections without it are left out of the sitemap. Return `null` for documents with no page. |
| `isSingleton?` | `boolean` | Only one document may exist (site settings, navigation). The admin opens it directly; a second create fails with `CONFLICT`. Read it with `readSingleton(name)`. |
| `slugField?` | `string` | Field used for slug lookups. Defaults to a field named `slug` (`getSlugField()`). |
| `blocksField?` | `string` | Field holding the page body. Defaults to the first `blocks` field (`getBlocksField()`). |
| `imageField?` | `string` | Featured image for thumbnails, `cmsHead`, and JSON-LD. Defaults to the first `image` field (`getImageField()`). |
| `access?` | `CollectionAccess` | Narrow who can `read`, `write`, `create`, `update`, `publish`, or `delete` (see [Access control](#access-control)). |
| `hooks?` | `CollectionHooks` | Lifecycle hooks (see [Hooks](#hooks)). |
| `admin?` | `{ columns?, defaultSort? }` | Admin list defaults. `columns` is the default set of extra columns after the title (editors can toggle them with the column picker); `defaultSort` is `{ field, dir? }` (default: most recently updated first). |

## Field types

| `type` | Stores | Default | Notes |
| --- | --- | --- | --- |
| `text` | `string` | `''` | Single-line input. `min`/`max` bound the length. |
| `textarea` | `string` | `''` | Multi-line plain text. |
| `markdown` | `string` | `''` | GitHub-Flavored Markdown with the `MarkdownEditor` (toolbar, preview, AI). |
| `richtext` | `string` | `''` | Rich text stored as Markdown (CommonMark + GFM), so it diffs cleanly in the review queue and round-trips through AI models. Use `blocks` for structured layout. |
| `number` | `number` | `0` | `min`/`max` bound the value. |
| `boolean` | `boolean` | `false` | Checkbox. |
| `image` | `string` | `''` | A media URL (`/api/media/<id>`). Upload, media library, and (with an image adapter) AI generation. |
| `blocks` | `Array<Block>` | `[]` | Ordered typed blocks from `blockTypes`. See [Blocks & Rendering](./blocks-and-rendering). |
| `select` | `string` | first option | One of `options`. Optional selects also accept `''`. |
| `multiselect` | `Array<string>` | `[]` | Values from `options`. `min`/`max` bound the count. |
| `relation` | `string` or `Array<string>` | `''` / `[]` | ID(s) of documents in `collection`; `many: true` stores an array. |
| `date` | `string` | `''` | ISO date `YYYY-MM-DD`. |
| `datetime` | `string` | `''` | ISO datetime. |
| `json` | `JsonValue` | `{}` | Any JSON value, edited as validated JSON text. |
| `slug` | `string` | `''` | Lowercase kebab-case. When empty on save, generated from `from` (default: the collection's `titleField`). |
| `email` | `string` | `''` | Format-checked email address. |
| `url` | `string` | `''` | `http(s):`, `mailto:`, `tel:`, or a path starting with `/`. |
| `color` | `string` | `''` | Hex color (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`). |
| `group` | `object` | sub-field defaults | One nested object described by `fields`. |
| `array` | `Array<object>` | `[]` | A repeatable list of objects described by `fields`. `min`/`max` bound the item count. |

## Field properties

| Property | Type | Description |
| --- | --- | --- |
| `name` | `string` | Key on the document or block. |
| `label` | `string` | Label in forms, validation messages, and AI tool descriptions. |
| `type` | `FieldType` | One of the types above. |
| `required?` | `boolean` | `true` rejects empty values (`''`, missing). `false` makes scalar fields optional with their default. |
| `defaultValue?` | `JsonValue` | Value for new documents and blocks (`emptyDoc`, `emptyBlock`), and the schema default. |
| `description?` | `string` | Help text appended to the schema description; shown to editors and agents. |
| `options?` | `ReadonlyArray<string \| { value, label }>` | Choices for `select` and `multiselect`. |
| `collection?` | `string` | Target collection of a `relation`. |
| `many?` | `boolean` | `relation` stores an array of IDs. |
| `fields?` | `Array<Field>` | Sub-fields of a `group` or `array`. |
| `from?` | `string` | Source field for a `slug` (default: `titleField`). |
| `min?` / `max?` | `number` | The value for `number`, the length for text types, the item count for `multiselect`, `array`, and `relation` with `many`. |
| `unique?` | `boolean` | Reject a value another document in the collection already has (top-level fields). |
| `index?` | `boolean` | Create a database index on this top-level field for fast `where` filters and sorting. |
| `validate?` | `FieldValidator` | Extra server-side validation (see below). |
| `access?` | `{ read?, write? }` | Field-level access rules (see [Access control](#access-control)). |

## Validation

Validation runs in two layers:

1. **Schema** — `schemaFor(collection)` checks types, `required`, `min`/`max`, `select` options, and the `slug`/`email`/`url`/`color` formats. It is plain Zod, so it also works on the client.
2. **Server rules** — before every save, staged change, and approval, the engine runs each field's `validate` (at any depth, including inside `group` and `array` items) and checks `unique`.

`validate` is either a function or any [Standard Schema](https://standardschema.dev) (Zod, Valibot, ArkType, …). A function receives the value and `{ doc, id, collection }` and returns an error message, or nothing when the value is valid. It may be async.

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'
import { z } from 'zod'

export const event = defineCollection({
  name: 'event',
  label: 'Events',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'startsAt', label: 'Starts', type: 'datetime', required: true },
    {
      name: 'endsAt',
      label: 'Ends',
      type: 'datetime',
      validate: (value, { doc }) =>
        typeof value === 'string' &&
        typeof doc.startsAt === 'string' &&
        value < doc.startsAt
          ? 'Must be after the start time'
          : undefined,
    },
    {
      name: 'capacity',
      label: 'Capacity',
      type: 'number',
      validate: z.number().int().positive(),
    },
  ],
})
```

Failures throw a `CmsError` with code `VALIDATION_FAILED` (HTTP 422) and `details: Array<{ path: Array<string>, message: string }>`, which the admin maps back onto the fields.

## Access control

Built-in roles (`viewer`, `author`, `editor`, `admin`) grant global permissions; see [Authentication & Authorization](../architecture/authentication). Collections and fields can narrow them further. A rule is either an allow-list of role names or a predicate `({ session, doc }) => boolean`:

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'

export const invoice = defineCollection({
  name: 'invoice',
  label: 'Invoices',
  titleField: 'number',
  access: {
    read: ['editor', 'admin'],
    publish: ['admin'],
    delete: ({ session, doc }) => session.isAdmin && doc?.published !== true,
  },
  fields: [
    { name: 'number', label: 'Number', type: 'text', required: true },
    {
      name: 'internalNotes',
      label: 'Internal notes',
      type: 'textarea',
      access: { read: ['admin'], write: ['admin'] },
    },
  ],
})
```

- Collection actions are `read`, `write`, `create`, `update`, `publish`, and `delete`. `create` and `update` fall back to `write`. An omitted action uses the role's global permission.
- A field's `read` rule hides it from users who fail it, in the admin and in API responses alike. A field's `write` rule makes the server ignore changes to it from users who fail it.
- API keys can additionally be scoped to a list of collections.

## Hooks

Every hook may be async; the engine awaits it. Throwing from a `before*` hook aborts the write.

| Hook | Arguments | Runs |
| --- | --- | --- |
| `beforeValidate` | `{ doc, id, operation, actor }` | Before validation, on saves and when a change is staged. May return a transformed doc (merged over the input). |
| `beforeChange` | `{ doc, id, operation, actor }` | After validation, right before a commit (direct save or approval). May return a transformed doc. |
| `afterChange` | `{ doc, id, operation, actor }` | After a commit, with the committed document. |
| `afterRead` | `{ doc, id }` | On every read. May return a transformed doc. |
| `beforeDelete` | `{ id, actor }` | Before a delete commits. |
| `afterDelete` | `{ id, actor }` | After a delete commits. |

`operation` is `'create'` or `'update'`. `actor` identifies who made the change (`human`, an agent name such as `content-agent`, `mcp`, or `webmcp`).

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'

export const article = defineCollection({
  name: 'article',
  label: 'Articles',
  titleField: 'title',
  hooks: {
    beforeValidate: ({ doc }) => ({
      ...doc,
      title: typeof doc.title === 'string' ? doc.title.trim() : doc.title,
    }),
    afterChange: async ({ id, operation }) => {
      await fetch('https://example.com/revalidate', {
        method: 'POST',
        body: JSON.stringify({ id, operation }),
      })
    },
    beforeDelete: ({ id }) => {
      if (id === 'home') throw new Error('The home article cannot be deleted.')
    },
  },
  fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
})
```

For outgoing notifications on publish, unpublish, and delete, prefer [webhooks](../api/cms-core#cmswebhook-and-cmswebhookevent), which are signed and retried.

## System metadata

Every document can carry these fields in addition to its own (`SystemMetadata`):

| Field | Type | Description |
| --- | --- | --- |
| `published` | `boolean` | Live on the public site. |
| `slug` | `string` | URL slug, used when the collection has no explicit `slugField`. |
| `publishAt` | `string` | ISO datetime to publish automatically. |
| `unpublishAt` | `string` | ISO datetime to unpublish automatically. |
| `locale` | `string` | BCP 47 locale tag (`en`, `de`, …). |
| `translationOf` | `string` | ID of the canonical document this one translates. |
| `translations` | `Record<string, string>` | Locale → translated document ID. |
| `_revision` | `number` | Revision number, incremented on every commit. Pass it back as `expectedRevision` for optimistic concurrency. |
| `_updatedAt` | `string` | ISO timestamp of the last commit. |

Scheduled publishing and unpublishing run as the store is used and from `runScheduledPublishing()` (call it from a cron job for exact timing on idle sites). See [Drafts & workflow](../api/cms-core-server#workflow-drafts-review-queue-revisions-scheduling).

## End-to-end types

`InferDoc` and `InferBlock` turn a collection or block definition into a document type:

```ts validate=type
import { defineBlock, defineCollection } from '@tanstack/cms-core'
import type { InferBlock, InferDoc } from '@tanstack/cms-core'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'category', label: 'Category', type: 'select', options: ['news', 'guides'] },
    { name: 'related', label: 'Related', type: 'relation', collection: 'post', many: true },
    {
      name: 'links',
      label: 'Links',
      type: 'array',
      fields: [
        { name: 'label', label: 'Label', type: 'text' },
        { name: 'href', label: 'URL', type: 'url' },
      ],
    },
  ],
})

const callout = defineBlock({
  type: 'callout',
  label: 'Callout',
  fields: [{ name: 'tone', label: 'Tone', type: 'select', options: ['info', 'warning'] }],
})

type Post = InferDoc<typeof post>
// { title: string; category: 'news' | 'guides'; related: Array<string>;
//   links: Array<{ label: string; href: string }> } & SystemMetadata

type Callout = InferBlock<typeof callout>
// { _type: 'callout'; tone: 'info' | 'warning' }

export const sample: Post = {
  title: 'Hello',
  category: 'news',
  related: [],
  links: [{ label: 'Docs', href: '/docs' }],
}
export const block: Callout = { _type: 'callout', tone: 'info' }
```

Register your config once to type the whole stack — `RegisteredDoc<'post'>`, the typed `@tanstack/cms-client` collection helpers, and `adminPath()`:

```ts
// src/cms.config.ts
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({ collections, blockTypes })

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

```ts
import type { RegisteredDoc } from '@tanstack/cms-core'

type Post = RegisteredDoc<'post'> // InferDoc of your `post` collection
```

## SEO fields and redirects

`seoField()` returns a `group` field named `seo` with a meta title (max 70), meta description (max 160), social image, canonical URL, and a "Hide from search engines" (`noindex`) flag. `cmsHead()` and the sitemap read it when present.

`redirectsCollection(name = 'redirect')` returns a collection of redirects: `from` (a path starting with `/`, unique and indexed), `to` (a path or URL), and `permanent` (301 when true, the default; 302 otherwise). Add it to `collections`; the public catch-all route, the `/p/$id` and `/post/$id` routes, and `handleRedirect()` consult it for paths with no document. Use `defineCms({ seo: { redirectsCollection } })` if you register it under another name.

## Seed content

`seed` writes initial documents when the store is empty, so a fresh clone or container is not blank. `tanstack-cms seed` writes it on demand (`--force` re-applies it).

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import type { SeedStore } from '@tanstack/cms-core'

const seed: SeedStore = {
  documents: {
    post: {
      'hello-world': {
        title: 'Hello world',
        body: 'Your first post.',
        published: true,
      },
    },
  },
}

export const cms = defineCms({
  collections: {
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'body', label: 'Body', type: 'markdown' },
      ],
    },
  },
  blockTypes: [],
  seed,
})
```

## Schema helpers

These client-safe helpers from `@tanstack/cms-core` read the registered config:

| Helper | Returns |
| --- | --- |
| `collections()` | `Record<string, Collection>` |
| `blockTypes()` / `blockTypeMap()` | The block palette as an array / keyed by `type` |
| `schemaFor(collection)` | Zod object for a full document, including system metadata |
| `scalarSchemaFor(collection)` | Zod object without `blocks` fields (for AI structured output) |
| `emptyDoc(collection)` / `emptyBlock(type)` / `emptyArrayItem(field)` | New values with every field defaulted |
| `fillDerivedFields(collection, doc)` | Fills empty `slug` fields from their source |
| `slugify(text)` | Lowercase kebab-case (`"Héllo, World!"` → `"hello-world"`) |
| `normalizeFieldOptions(options)` | `Array<{ value, label }>` |

See the [`@tanstack/cms-core` reference](../api/cms-core) for signatures.

## Next steps

- [Blocks & Rendering](./blocks-and-rendering) — define block types and render them.
- [Building Pages & Custom Routes](./building-pages) — load documents and render your own routes.
- [Theming & Layout Variants](./theming-and-variants) — colors, fonts, and layouts.
- [Storage & Persistence](../architecture/storage) — where documents, revisions, and media live.
