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
  imageField: 'hero',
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
  summaryField: 'excerpt',
  bodyField: 'body',
  dateField: 'publishedDate',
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
  collections: [settings, page, post, author, redirectsCollection()],
  blockTypes: [
    defineBlock({
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text', type: 'markdown' }],
    }),
  ],
})
```

`defineCollection()` and `defineBlock()` are identity helpers with `const` type parameters: they keep literal field names, types, and `select` options so `InferDoc` and `InferBlock` produce precise types. `defineCms()` registers the config (read back with `getCmsConfig()`) and returns it resolved, with `collections` keyed by name (`cms.collections.post`).

## Collection options

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | Unique collection name. Documents, admin routes (`/edit/$collection/$id`), the API, and `RegisteredDoc<'post'>` address the collection by it; `defineCms` throws on a repeat. |
| `label` | `string` | Plural label shown in the admin. |
| `titleField` | `string` | Field used as the document title in lists, search, and `cmsHead`. |
| `fields` | `Array<Field>` | Ordered field descriptors. |
| `path?` | `(doc, id) => string \| null` | Public URL of a document. Used by `/sitemap.xml` and "View" links; collections without it (or a `publicPrefix`) are left out of the sitemap. Return `null` for documents with no page. Wins over `publicPrefix`. |
| `publicPrefix?` | `string` | Serve the collection's documents at `{publicPrefix}/{locator}` (`'/docs'`, or `'/'` for the site root), with a [catch-all route](../api/routes-and-endpoints#collection-routes) and a default `path` (see [Public URLs](#public-urls)). Unique across collections. |
| `isSingleton?` | `boolean` | Only one document may exist (site settings, navigation). The admin opens it directly; a second create fails with `CONFLICT`. Read it with `readSingletonAs(ctx, name)`. |
| `readOnly?` | `boolean` | Disallow creating, updating, staging, or deleting documents in this collection (`FORBIDDEN`). Automatically `true` when `storage` is a read-only adapter. |
| `storage?` | `StorageAdapter` | Per-collection storage adapter, overriding the global `defineCms({ storage })` for this collection's documents. |
| `slugField?` | `string` | Field used for slug lookups. Defaults to a field named `slug` (`getSlugField()`). |
| `locatorStrategy?` | `LocatorStrategy` | How a document's locator is derived (see [Locators](#locators)). Defaults to `slugOrId`. |
| `blocksField?` | `string` | Field holding the page body. Defaults to the first `blocks` field (`getBlocksField()`). |
| `imageField?` | `string` | Featured image for thumbnails, the on-page editor, `cmsHead`, and JSON-LD. Defaults to the first `image` field (`getImageField()`). |
| `summaryField?` | `string` | Short summary for cards, meta descriptions, and the on-page editor (`getSummaryField()`). No default. |
| `bylineField?` | `string` | Author name for bylines and JSON-LD `author` (`getBylineField()`). No default. |
| `bodyField?` | `string` | Long-form body of a flat (non-block) document. Defaults to the first `markdown` or `richtext` field that isn't the `summaryField` (`getBodyField()`). |
| `dateField?` | `string` | Publication date for JSON-LD `datePublished` (`getDateField()`). No default. |
| `schemaType?` | `string` | schema.org type for JSON-LD, e.g. `'BlogPosting'`. Article types also set `og:type` to `article`. Defaults to `'WebPage'`. |
| `migrations?` | `Array<ContentMigration>` | Data migrations for stored documents (see [Content migrations](#content-migrations)). |
| `access?` | `CollectionAccess` | Narrow who can `read`, `write`, `create`, `update`, `publish`, or `delete` (see [Access control](#access-control)). |
| `hooks?` | `CollectionHooks` | Lifecycle hooks (see [Hooks](#hooks)). |
| `admin?` | `{ columns?, defaultSort? }` | Admin list defaults. `columns` is the default set of extra columns after the title (editors can toggle them with the column picker); `defaultSort` is `{ field, dir? }` (default: most recently updated first). |

`imageField`, `summaryField`, `bylineField`, `bodyField`, and `dateField` are the collection's content **roles**: what post cards, the on-page editor, and `cmsHead` read. Declare them. Nothing is guessed from field names: an undeclared summary, byline, or date is empty, and a block never stands in for a document field. The only defaults are single rules on field types: the first `image` field is the image, the first `markdown` or `richtext` field is the body, the first `blocks` field holds the blocks, and a field named `slug` is the slug. `getCollectionRoles(collection)` returns every role at once. To declare what the removed name-based fallbacks used to pick, run `pnpm codemod explicit-roles <path-to-your-app>` from a TanStack CMS checkout.

## Field types

| `type` | Stores | Default | Notes |
| --- | --- | --- | --- |
| `text` | `string` | `''` | Single-line input. `min`/`max` bound the length. |
| `textarea` | `string` | `''` | Multi-line plain text. |
| `markdown` | `string` | `''` | GitHub-Flavored Markdown with the `MarkdownEditor` (toolbar, preview, AI). Set `media: true` to embed uploaded images and videos. |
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
| `slug` | `string` | `''` | Lowercase kebab-case. When empty on save, generated from `from` (default: the collection's `titleField`). With `nested: true`, `/`-separated kebab-case segments (`guides/intro`), or `/` for the collection root. The slug is the document's [locator](#locators). |
| `email` | `string` | `''` | Format-checked email address. |
| `url` | `string` | `''` | `http(s):`, `mailto:`, `tel:`, or a path starting with `/`. |
| `color` | `string` | `''` | Hex color (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`). |
| `group` | `object` | sub-field defaults | One nested object described by `fields`. |
| `array` | `Array<object>` | `[]` | A repeatable list of objects described by `fields`. `min`/`max` bound the item count. |

## Runtime object and array definitions

Objects use `type: 'group'`; ordered arrays of objects use `type: 'array'`.
Both declare their nested shape with `fields`, and nest recursively. The CMS
validates each item, applies defaults, and provides object/array editors with
add, remove, and reorder controls. `min` and `max` on arrays limit item counts.

Use `dataFieldsSchema` to validate JSON metadata before registering it as CMS
fields. `dataFieldSchema` validates one descriptor. These accept serializable
built-in scalar fields, objects, and arrays; executable validators, custom inputs,
and custom field types stay in code. Definitions support six field levels and
200 fields total, with unique names within each object. A name can be reused
inside separate objects.

```ts validate=type
import { dataFieldsSchema, defineCollection } from '@tanstack/cms-core'

const fields = dataFieldsSchema.parse([
  { name: 'title', label: 'Title', type: 'text', required: true },
  { name: 'instructions', label: 'Instructions', type: 'markdown', required: false },
  {
    name: 'ingredients', label: 'Ingredients', type: 'array', max: 100,
    fields: [
      { name: 'name', label: 'Ingredient', type: 'text', required: true },
      { name: 'quantity', label: 'Quantity', type: 'number', min: 0, defaultValue: 0 },
      { name: 'unit', label: 'Unit', type: 'text', required: false },
    ],
  },
])
const recipes = defineCollection({ name: 'recipes', label: 'Recipes', titleField: 'title', bodyField: 'instructions', fields })
void recipes
```

An array defaults to `[]`. Explicit array defaults are validated, and nested
item defaults are filled. An object uses its declared default or its child field
defaults; missing child fields are validated and defaulted recursively.

For schema evolution, `compareFieldDefinitions(before, after)` reports additive
field paths, label changes, and changes that require an explicit migration plan.
It checks fields inside both objects and arrays. `applyFieldAdditions(doc, before,
after)` fills added defaults in every existing item while preserving its values
and order. It also handles objects inside arrays and arrays inside objects.
Neither helper writes storage; a distribution owns authorization, version
checks, validation of the transformed records, and transaction boundaries.
TanStack Base uses these CMS helpers to migrate committed and pending records
atomically and to upgrade older revisions when restored.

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
| `nested?` | `boolean` | `slug` only: allow `/` between segments. Each segment is validated and slugified on its own, and `/` alone is the collection root. |
| `min?` / `max?` | `number` | The value for `number`, the length for text types, the item count for `multiselect`, `array`, and `relation` with `many`. |
| `unique?` | `boolean` | Reject a value another document in the collection already has (top-level fields). Uniqueness spans every locale, so translations need distinct values. Empty values are ignored. |
| `index?` | `boolean` | Create a database index on this top-level field for fast `where` filters and sorting. |
| `validate?` | `FieldValidator` | Extra server-side validation (see below). |
| `showWhen?` | `{ field, equals?, oneOf? }` | Show this field only when a sibling matches (see [Conditional fields](#conditional-fields)). |
| `access?` | `{ read?, write? }` | Field-level access rules (see [Access control](#access-control)). |
| `input?` | `string` | Name of an admin editor input for this one field, overriding its type's input: a key of `inputs` in your renderers module (see [Custom inputs and cells](#custom-inputs-and-cells)). |
| `media?` | `boolean` | `markdown` / `textarea` / `richtext` only: show an **Insert media** control to upload or pick images and videos and embed them in the body. Images embed as `![alt](url)`, videos as `![alt](url.mp4)` — the shared renderer turns a video URL into a `<video controls>` element. The library accepts MP4/M4V, QuickTime, WebM, and Ogg uploads. |

## Custom field types

Register your own field types with `defineFieldType()` and `defineCms({ fieldTypes })`. A definition supplies the value schema (used for validation and agent tool schemas), a default, and a hint for agents. It is data only; its admin input and list cell live in your renderers module (see [Custom inputs and cells](#custom-inputs-and-cells)):

```ts
import { z } from 'zod'
import { defineCms, defineFieldType } from '@tanstack/cms-core'

const rating = defineFieldType({
  name: 'rating',
  hint: '1-5 stars',
  schema: (field) => z.number().int().min(field.min ?? 1).max(field.max ?? 5),
  defaultValue: 3,
})

declare module '@tanstack/cms-core' {
  interface CustomFieldTypes {
    rating: number
  }
}

export const cms = defineCms({
  fieldTypes: [rating],
  collections: [
    defineCollection({
      name: 'review',
      label: 'Reviews',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'stars', label: 'Stars', type: 'rating' },
      ],
    }),
  ],
  blockTypes: [],
})
```

Augmenting `CustomFieldTypes` makes `InferDoc` type the value (`stars: number`); without it the value is `JsonValue`. A field that uses an unregistered type throws when its schema is built.

### Custom inputs and cells

The admin's React components for fields live in the same renderers module as block renderers, so collections and field types stay free of React. `fieldTypes` gives a custom type its editor `input` and list `cell`; `inputs` holds named inputs that a single field picks with `input: '<name>'`:

```tsx validate=type
// src/cms.renderers.tsx
import { defineRenderers } from '@tanstack/cms-ui-react'
import type { FieldCellProps, FieldInputProps } from '@tanstack/cms-core'

function RatingInput({ value, onChange, disabled }: FieldInputProps) {
  return (
    <input
      type="range"
      min={1}
      max={5}
      value={Number(value)}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  )
}

function RatingCell({ value }: FieldCellProps) {
  return <>{'★'.repeat(Number(value))}</>
}

function SkuInput({ value, onChange }: FieldInputProps) {
  return (
    <input
      className="font-mono uppercase"
      value={String(value ?? '')}
      onChange={(e) => onChange(e.target.value.toUpperCase())}
    />
  )
}

export const renderers = defineRenderers({
  fieldTypes: { rating: { input: RatingInput, cell: RatingCell } },
  // { name: 'sku', label: 'SKU', type: 'text', input: 'sku' }
  inputs: { sku: SkuInput },
})
```

Name the module in `createRoutes(definition, { renderers: '../cms.renderers.tsx' })` and the admin routes use it. In your own admin built from `@tanstack/cms-ui-react/primitives`, pass the object to `FieldInput`, `CollectionSection`, or `columnFields` as `renderers`.

A field's named input comes first, then its type's input, then the built-in control; a custom type without an input is edited as JSON, and one without a cell isn't offered as a list column. A field naming an input that isn't bound logs a warning and uses its type's input. `fieldTypes` takes custom types only: give a built-in field its own input with `input: '<name>'`. A field with an `input` component, or a field type with `input` or `cell`, throws when the config loads.

## Validation

Validation runs in two layers:

1. **Schema** — `schemaFor(collection)` checks types, `required`, `min`/`max`, `select` options, and the `slug`/`email`/`url`/`color` formats. It is plain Zod, so it also works on the client.
2. **Server rules** — before every save, staged change, and approval, the engine runs each field's `validate` (at any depth, including inside `group` and `array` items), checks that every `relation` value (at any depth, including inside blocks) names an existing document, and checks `unique`. Uniqueness is checked again inside the commit transaction, so two concurrent saves can't both claim the same value. The SQL adapters also create a partial unique index per `unique` field, which covers writers in other processes. If existing documents already share a value, startup logs a warning and only the engine's check applies; `tanstack-cms migrate` fails with the duplicated fields until you fix them.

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

`schemaIssues(collection, doc)` runs the schema layer without saving, plus `required` on the fields that `showWhen` shows. It returns the same `{ path, message }` issues a write would. The admin's edit form and [`DocForm`](../api/cms-ui-react#validation) run it on blur and before every save, so the user sees schema errors on the fields they can edit before anything is sent. `validate` runs only on the server: a function may use server-only code, and it gets the document's `id`. To check a rule in the browser too, pass it to `DocForm`'s `fieldValidators`.

## Conditional fields

A field can declare `showWhen` to appear only when a *sibling* field matches. The condition is declarative (and serializable), so it works the same in the admin form and on the server:

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'

export const link = defineCollection({
  name: 'link',
  label: 'Links',
  titleField: 'label',
  fields: [
    { name: 'label', label: 'Label', type: 'text', required: true },
    {
      name: 'linkType',
      label: 'Link type',
      type: 'select',
      options: ['internal', 'external'],
      required: true,
    },
    {
      name: 'externalUrl',
      label: 'External URL',
      type: 'url',
      required: true,
      // Shown (and required) only when linkType === 'external'.
      showWhen: { field: 'linkType', equals: 'external' },
    },
  ],
})
```

- `field` — the sibling field name to test.
- `equals` — visible when the sibling value strictly equals this (deep-equal for arrays/objects).
- `oneOf` — visible when the sibling value is one of these. When both `equals` and `oneOf` are given, either match shows the field.

**Scope.** Siblings resolve within the enclosing object: the collection root, the `group` value, or the current `array` item (and block fields). So an `array` item can show one of its sub-fields based on another sub-field in the *same* item.

**Semantics for a hidden field.** A hidden field is not rendered in the admin form, and it is skipped entirely by validation: its `required`, `validate`, and `min`/`max` never block a save while it is hidden, and nested sub-fields of a hidden `group`/`array` are not validated either. The stored value of a hidden field is **left as-is** (not cleared), so toggling the controlling field back makes previous input reappear. `required` is enforced only when the field is visible.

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
- Field rules apply at any depth: `group` and `array` sub-fields can have their own `access`. When a write changes an array, items are matched to the stored ones by `_key` or `id`, falling back to position.
- Field predicates receive the whole document as `doc`. For `read` that's the document being returned. For `write` it's the stored document (the incoming one on create), so a write can't pass a rule by changing the values the rule checks.
- Filters and sorts on a field the session can't read, including nested paths like `pricing.cost`, fail with `FORBIDDEN`.
- API keys can additionally be scoped to a list of collections.

## Editing documents in your own UI

The admin's edit screen is generated from these definitions, and a bespoke app can generate the same form. `DocForm` from `@tanstack/cms-ui-react/primitives` takes a collection name, renders a control for each field in schema order, and applies the rules above: fields hidden by `showWhen` aren't shown, with `access` the session's field rules hide or lock fields, and the schema's checks run on blur and before each submit. The draft lives in a TanStack Form instance. On submit, your handler gets a patch of the fields that changed, and you decide where it goes:

```tsx validate=type
import { DocForm } from '@tanstack/cms-ui-react/primitives'
import { useCmsAuth } from '@tanstack/cms-ui-react'
import type { Doc } from '@tanstack/cms-core'

export function InvoiceForm({ invoice, save }: { invoice: Doc; save: (patch: Doc) => Promise<void> }) {
  const session = useCmsAuth()
  return (
    <DocForm
      collection="invoice"
      defaultValue={invoice}
      access={{ session, doc: invoice }}
      onSubmit={(patch) => save(patch)}
    >
      {({ dirty, submitting }) => (
        <button type="submit" disabled={!dirty || submitting}>
          Save
        </button>
      )}
    </DocForm>
  )
}
```

To change how a field type looks, pass `fieldRenderers`, keyed by field type, for example `fieldRenderers={{ number: Stepper }}`. Each renderer receives the props of `FieldInput`, which renders every other type. See the [`DocForm` reference](../api/cms-ui-react#docform) for controlled use, `useDocForm`, and submit metadata.

## Hooks

A hook is the engine asking, just before or after a document operation, whether it should transform or reject the data. `beforeCommit` runs inside the storage transaction for checks that must observe and guard related documents atomically. The other pre-write hooks run before the transaction. Anything that reacts to the result after the commit is an [event handler](../architecture/events-and-hooks) instead. Every hook may be async; the engine awaits it. Keep each one under about 50ms: outside production the engine warns once per hook that runs longer.

| Hook | Arguments | Runs |
| --- | --- | --- |
| `preValidate` | `{ doc, id, operation, actor }` | Before validation, on saves and when a change is staged. May return a transformed doc (merged over the input). |
| `postValidate` | `{ doc, id, operation, actor }` | After validation and before the write transaction. May return a transformed doc, which is re-validated. |
| `beforeCommit` | `{ before, after, id, actor, tx }` | Inside the same transaction before live changes commit. Throw to veto. `before` is `null` on create and `after` is `null` on delete. Release hooks see all proposed release values through `tx`. |
| `preDelete` | `{ id, actor }` | Before the delete transaction. Throw to veto. |
| `postRead` | `{ doc, id, access }` | On every read. May return a transformed doc (the response only; never stored). `access` is the reader's [access context](../api/cms-core-server#access-contexts). |
| `afterChange` | `{ doc, id, operation, actor }` | **Deprecated.** After a commit, with the committed document. Use a `document.created` / `document.updated` event handler. |
| `afterDelete` | `{ id, actor }` | **Deprecated.** After a delete commits. Use a `document.deleted` event handler. |

`operation` is `'create'` or `'update'`. `actor` identifies who made the change (`human`, an agent name such as `content-agent`, `mcp`, or `webmcp`).

`beforeCommit` runs for direct commits, approvals, scheduled publication, release activation and rollback, and deletes. Staging alone does not run it. The `tx` object is the current transaction. Acquire every lock before reading related documents whose state participates in the invariant. The hook may veto by throwing but must not mutate documents or perform external work. Raw imports, seed writes, content migrations, and direct adapter writes bypass lifecycle hooks.

```ts validate=type
import { defineCollection, defineEventHandler } from '@tanstack/cms-core'

export const article = defineCollection({
  name: 'article',
  label: 'Articles',
  titleField: 'title',
  hooks: {
    preValidate: ({ doc }) => ({
      ...doc,
      title: typeof doc.title === 'string' ? doc.title.trim() : doc.title,
    }),
    preDelete: ({ id }) => {
      if (id === 'home') throw new Error('The home article cannot be deleted.')
    },
  },
  fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
})

// Post-commit work goes in an event handler: `defineCms({ eventHandlers: [revalidate] })`.
export const revalidate = defineEventHandler({
  on: 'document.updated',
  collection: 'article',
  run: async ({ event }) => {
    await fetch('https://example.com/revalidate', {
      method: 'POST',
      body: JSON.stringify({ id: event.documentId }),
    })
  },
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
| `locale` | `string` | BCP 47 locale tag (`en`, `de`, …). With [`defineCms({ i18n })`](../api/cms-core#cmsi18nconfig), one of the configured codes (default `defaultLocale`). |
| `translationOf` | `string` | ID of the canonical document this one translates. |
| `translations` | `Record<string, string>` | Locale → translated document ID. |
| `_revision` | `number` | Revision number, incremented on every commit. Pass it back as `expectedRevision` for optimistic concurrency. |
| `_updatedAt` | `string` | ISO timestamp of the last commit. |
| `_contentVersion` | `number` | Data-migration version the document was written at. Set by the engine on collections with `migrations`. |

Scheduled publishing and unpublishing run as the store is used and from `runScheduledPublishing()` (call it from a cron job for exact timing on idle sites). See [Drafts & workflow](../api/cms-core-server#workflow-drafts-review-queue-revisions-scheduling).

## Locators

A document's locator is its lookup key within the collection, what `get({ collection, locator })` finds it by. It is not a document field: results carry it as `locator` next to `id`, so a field named `locator` never collides.

By default (`slugOrId`) the locator is the slug, or the id when the document has no slug. Locators are normalized: leading, trailing and doubled `/` are dropped. Writes enforce three rules, failing with `VALIDATION_FAILED` on the slug field:

- A locator is unique per collection and locale. Two documents in different locales may share one, and a `localized` slug gives a document one locator per locale.
- A single-segment slug may not be another document's id in the same locale. Ids never contain `/`, so nested slugs are never checked against ids.
- One document per collection and locale may be the collection root, the explicit `/` of a `nested: true` slug (locator `''`).

A slug the engine generates (the field was empty on save) never fails these rules for being taken: it gets `-2`, `-3`, … on its last segment instead, checked against committed documents. A staged create keeps that slug when approved. A slug you give is never changed.

A document at `guides` may sit next to documents at `guides/intro`. A trashed document gives up its locator, so restoring it fails while another document holds it.

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'
import type { LocatorStrategy } from '@tanstack/cms-core'

const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    // 'guides/intro', or '/' for the home page
    { name: 'slug', label: 'Slug', type: 'slug', nested: true },
  ],
})

// Products located by SKU: `get({ collection: 'product', locator: 'sku/ab-12' })`.
const bySku: LocatorStrategy = {
  name: 'bySku',
  locate: ({ doc }) => (typeof doc.sku === 'string' && doc.sku ? `sku/${doc.sku}` : null),
}
const product = defineCollection({
  name: 'product',
  label: 'Products',
  titleField: 'title',
  locatorStrategy: bySku,
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'sku', label: 'SKU', type: 'text' },
  ],
})
void page
void product
```

A strategy's `locate({ collection, id, doc, locale })` must be pure and return a normalized locator, `''` for the root, or `null` for no locator in that locale. Storage keeps the locators in its own index, recomputed on every write. The engine fills it from the stored documents on first start and rebuilds it when the config changes how locators are derived (a new collection, a `locatorStrategy`, a slug field made `localized` or `nested`). Documents that already share a locator are logged as a warning: the first id keeps it, and saving another fails until its slug changes.

### Public URLs

`publicPrefix` puts a collection's locators on the site. With `publicPrefix: '/docs'`, the document at `guides/intro` is served at `/docs/guides/intro` and the collection root at `/docs`; with `'/'`, they're served at `/guides/intro` and `/`. [`createRoutes()`](../api/routes-and-endpoints#collection-routes) mounts the catch-all route, and the prefix also gives the collection a default `path` (so the sitemap and "View" links use the same URL); an explicit `path` still wins. `documentPath(collection, doc, id)` returns that URL, or `null`.

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'

export const docs = defineCollection({
  name: 'docs',
  label: 'Docs',
  titleField: 'title',
  bodyField: 'body',
  publicPrefix: '/docs',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'slug', label: 'Slug', type: 'slug', from: 'title', nested: true },
    { name: 'body', label: 'Body', type: 'markdown' },
  ],
})
```

A locator of a collection with a `publicPrefix` may not start with a segment another route owns under the prefix, because that route would win. At the site root that is `api`, the admin base path, and any app route; under `/docs`, any route like `/docs/search`. Writes fail with `VALIDATION_FAILED`, and a generated slug steps past it (`api-2`).

When a published document's URL changes (its slug moved, say), the engine adds a permanent redirect from the old URL to the new one in the [redirects collection](#seo-fields-and-redirects), in the same transaction. This applies to every collection with a URL, from `path` or `publicPrefix`. Redirects that pointed at the old URL are retargeted, so chains stay one hop, and a redirect from the new URL is removed. Nothing is added when the document is a draft before or after the change, or when the CMS has no redirects collection.

## Content migrations

Changing a collection's fields doesn't touch documents already stored. To reshape them, add a `migrations` step with a version and an `up(doc)` function:

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'

export const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'tags', label: 'Tags', type: 'multiselect', options: ['news'] },
  ],
  migrations: [
    {
      version: 1,
      description: 'Rename headline to title',
      up: ({ headline, ...doc }) => ({ ...doc, title: headline }),
    },
    { version: 2, up: (doc) => ({ ...doc, tags: doc.tags ?? [] }) },
  ],
})
```

- **Versions**: positive integers, unique within the collection. Steps run in ascending order.
- **Stamping**: every write stamps the document with the latest version (`_contentVersion`). Documents stored without a stamp are version 0.
- **Reads**: older documents are upgraded in memory on every read, so the new code sees only the new shape as soon as it deploys.
- **Writes**: an incoming document with an older stamp (a restored revision, an editor tab opened before the deploy) is upgraded before validation. A document without a stamp is assumed to be in the current shape.
- **Persisting**: `tanstack-cms migrate` rewrites stale documents and pending changes, validating each result against the collection schema. Each collection migrates in one transaction, so an invalid result writes nothing. A migration doesn't bump `_revision` or `_updatedAt`. Revisions stay as written, and are upgraded when restored.

`up` runs on every read of an older document, so keep it pure: no I/O and no side effects. Take a backup (`tanstack-cms backup`) before running `migrate`. Run `migrate --dry-run` first to check that every document upgrades and validates.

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

`redirectsCollection(name = 'redirect')` returns a collection of redirects: `from` (a path starting with `/`, unique and indexed), `to` (a path or URL), and `permanent` (301 when true, the default; 302 otherwise). Add it to `collections`; the public catch-all route, the [collection routes](../api/routes-and-endpoints#collection-routes), the `/p/$id` and `/post/$id` routes, and `handleRedirect()` consult it for paths with no document. The engine adds redirects itself when a published document's URL changes (see [Public URLs](#public-urls)). Use `defineCms({ seo: { redirectsCollection } })` if you register it under another name.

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
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      bodyField: 'body',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'body', label: 'Body', type: 'markdown' },
      ],
    },
  ],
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
| `schemaIssues(collection, doc)` | The `{ path, message }` issues a write would report from the schema (see [Validation](#validation)) |
| `emptyDoc(collection)` / `emptyBlock(type)` / `emptyArrayItem(field)` | New values with every field defaulted |
| `fillDerivedFields(collection, doc)` | Fills empty `slug` fields from their source |
| `slugify(text, { nested? })` | Lowercase kebab-case (`"Héllo, World!"` → `"hello-world"`); with `nested`, per `/` segment |
| `normalizeLocator(text)` | A locator in canonical form (`"/guides//intro/"` → `"guides/intro"`, `"/"` → `""`) |
| `locatorStrategyOf(collection)` | The collection's `LocatorStrategy` (`slugOrId` unless it sets one) |
| `publicPrefixOf(collection)` / `normalizePublicPrefix(prefix)` | The collection's normalized `publicPrefix` (`'/docs'`, `''` for the site root, `null` when unset) / that normalization (`'docs/'` → `'/docs'`) |
| `documentPath(collection, doc, id)` | The document's public URL: `path()`, else `{publicPrefix}/{locator}`, else `null` |
| `normalizeFieldOptions(options)` | `Array<{ value, label }>` |

See the [`@tanstack/cms-core` reference](../api/cms-core) for signatures.

## Next steps

- [Blocks & Rendering](./blocks-and-rendering) — define block types and render them.
- [Building Pages & Custom Routes](./building-pages) — load documents and render your own routes.
- [Theming & Layout Variants](./theming-and-variants) — colors, fonts, and layouts.
- [Storage & Persistence](../architecture/storage) — where documents, revisions, and media live.
