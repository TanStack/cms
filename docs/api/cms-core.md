---
title: "@tanstack/cms-core"
id: api-cms-core
order: 1
description: "API reference for the client-safe exports of @tanstack/cms-core: configuration, schema helpers, theme utilities, UI components, and auth hooks."
keywords:
  - tanstack cms
  - api reference
  - "@tanstack/cms-core"
  - defineCms
  - BlockView
  - useCmsAuth
---

Client-safe exports from `@tanstack/cms-core`. All functions, components, and types in this entry point can be imported in both browser and server bundles.

---

## Configuration

### `defineCms(config)`

Registers the application's CMS configuration and returns the configuration object with its literal TypeScript types preserved (`const TConfig extends CmsConfig`).

```ts
export function defineCms<const TConfig extends CmsConfig>(
  config: TConfig,
): TConfig
```

```ts
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  theme: { name: 'Acme Docs' },
  collections: { /* ... */ },
  blockTypes: [ /* ... */ ],
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

#### Parameters

- `config`: `TConfig extends CmsConfig` — The site theme, collections, block palette, data directory, seed data, AI adapters, MCP settings, and authentication provider.

#### Returns

`TConfig` — The registered configuration object with narrow literal types preserved for type inference (`InferDoc`, `InferBlock`, and module augmentation via `Register`).

---

### `defineCollection(collection)` & `defineBlock(block)`

Type-preserving identity helpers for defining individual collections and blocks with literal field and option types (without needing `as const satisfies Collection` or `as const satisfies BlockType`).

```ts
export function defineCollection<const TCollection extends Collection>(
  collection: TCollection,
): TCollection

export function defineBlock<const TBlock extends BlockType>(
  block: TBlock,
): TBlock
```

```ts
import { defineBlock, defineCollection } from '@tanstack/cms-core'

const heroBlock = defineBlock({
  type: 'hero',
  label: 'Hero',
  fields: [{ name: 'heading', label: 'Heading', type: 'text' }],
})

const postCollection = defineCollection({
  name: 'post',
  label: 'Blog posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
})
```

---

### `getCmsConfig()`

Returns the currently registered `CmsConfig`. Throws an error if `defineCms()` has not been called yet.

```ts
import { getCmsConfig } from '@tanstack/cms-core'

const config = getCmsConfig()
console.log(config.theme?.name)
```

#### Returns

`CmsConfig`

---

## Theme & SEO Utilities

### `getTheme()`

Resolves the active theme from `getCmsConfig().theme`, merging custom token overrides on top of `DEFAULT_TOKENS`.

```ts
import { getTheme } from '@tanstack/cms-core'

const theme = getTheme()
// { name: 'Acme Docs', variant: 'docs', tokens: { ... }, fontLinks: [] }
```

#### Returns

`ResolvedTheme`

---

### `themeCss(theme?)`

Generates a CSS `:root` declaration string mapping every token in `getTheme().tokens` to `--cms-<key>: <value>;`.

```ts
import { themeCss } from '@tanstack/cms-core'

const cssText = themeCss()
```

#### Parameters

- `theme?`: `ResolvedTheme | CmsTheme` — Optional resolved theme or partial theme override (defaults to `getTheme()`).

#### Returns

`string` — Complete CSS stylesheet text ready to inject into a `<style>` tag.

---

### `DEFAULT_TOKENS`

Default CSS custom property map (`Record<string, string>`) used as the baseline before merging `theme.tokens`.

---

### `cmsHead(doc, options?)`

Builds `meta` and `links` arrays for a TanStack Router route `head()` method from a CMS document (`Doc` or `InferDoc<T>`). Automatically derives `<title>`, `<meta name="description">`, OpenGraph (`og:*`), Twitter Card (`twitter:*`), canonical `<link rel="canonical">`, and `noindex, nofollow` draft protection (`published === false`).

```ts
import { cmsHead } from '@tanstack/cms-core'

export const Route = createFileRoute('/p/$id')({
  loader: ({ params }) => getDoc({ data: { collection: 'page', id: params.id } }),
  head: ({ loaderData }) => cmsHead(loaderData, { collection: 'page' }),
})
```

#### Parameters

- `doc`: `TDoc | null | undefined` — Document object (`Doc` or `InferDoc<TCollection>`).
- `options?`: `CmsHeadOptions`
  - `collection?: string | Collection` — Collection name or definition used to resolve `titleField` and `imageField`.
  - `siteName?: string` — Override the site name appended to `<title>` (defaults to `getTheme().name`).
  - `title?: string` — Explicit page title override.
  - `description?: string` — Explicit meta description override.
  - `image?: string` — Explicit social/OpenGraph image URL override.
  - `canonicalUrl?: string` — Canonical URL for `<link rel="canonical">` and `og:url`.
  - `type?: 'website' | 'article'` — OpenGraph type (defaults to `'article'` for `'post'`, otherwise `'website'`).
  - `noIndexDrafts?: boolean` — When `true` (default), unpublished drafts emit `<meta name="robots" content="noindex, nofollow">`.

#### Returns

`CmsHeadResult` (`{ meta: Array<Record<string, string>>; links: Array<Record<string, string>> }`)

---

## Schema & Validation Helpers

### `collections()`

Returns the map of collections registered in `defineCms()`.

```ts
import { collections } from '@tanstack/cms-core'

const allCollections = collections()
```

#### Returns

`Record<string, Collection>`

---

### `blockTypes()`

Returns the array of block definitions registered in `defineCms()`.

```ts
import { blockTypes } from '@tanstack/cms-core'

for (const block of blockTypes()) {
  console.log(block.type, block.label)
}
```

#### Returns

`Array<BlockType>`

---

### `blockTypeMap()`

Returns a dictionary mapping `block.type` keys to their `BlockType` definitions.

```ts
import { blockTypeMap } from '@tanstack/cms-core'

const heroSpec = blockTypeMap()['hero']
```

#### Returns

`Record<string, BlockType>`

---

### `getBlocksField(collection)`

Returns the block-array field name for a collection, if one exists. Checks `collection.blocksField` first, falling back to the first field with `type: 'blocks'`.

```ts
import { collections, getBlocksField } from '@tanstack/cms-core'

const blocksFieldName = getBlocksField(collections().page) // e.g. 'blocks'
```

#### Parameters

- `collection`: `Collection`

#### Returns

`string | undefined`

---

### `getImageField(collection)`

Returns the primary image field name for a collection, if one exists. Checks `collection.imageField` first, falling back to the first field with `type: 'image'`.

```ts
import { collections, getImageField } from '@tanstack/cms-core'

const imageFieldName = getImageField(collections().post) // e.g. 'hero'
```

#### Parameters

- `collection`: `Collection`

#### Returns

`string | undefined`

---

### `getSlugField(collection)`

Returns the slug field name for a collection, if one exists. Checks `collection.slugField` first, falling back to a field named `'slug'`.

```ts
import { collections, getSlugField } from '@tanstack/cms-core'

const slugFieldName = getSlugField(collections().page) // e.g. 'slug'
```

#### Parameters

- `collection`: `Collection`

#### Returns

`string | undefined`

---

### `normalizeFieldOptions(options?)`

Normalizes a `select` or `multiselect` field's `options` array (which may contain plain strings or `{ value, label }` objects) into a uniform `Array<NormalizedFieldOption>`.

```ts
import { normalizeFieldOptions } from '@tanstack/cms-core'

const opts = normalizeFieldOptions(['draft', { value: 'pub', label: 'Published' }])
// [{ value: 'draft', label: 'draft' }, { value: 'pub', label: 'Published' }]
```

#### Parameters

- `options?`: `ReadonlyArray<FieldOption>`

#### Returns

`Array<NormalizedFieldOption>` (`Array<{ value: string; label: string }>`)

---

### `schemaFor(collection)`

Builds a full Zod `z.object(...)` validator for a `Collection`, including system metadata fields (`published`, `slug`, `publishAt`, `locale`, `translationOf`, `translations`, `_revision`, `_updatedAt`) and a validated `blocks` array when the collection includes a `'blocks'` field.

```ts
import { collections, schemaFor } from '@tanstack/cms-core'

const postSchema = schemaFor(collections().post)
const parsed = postSchema.parse(rawInput)
```

#### Parameters

- `collection`: `Collection` — Collection definition to build a Zod schema for.

#### Returns

`z.ZodObject<any>`

---

### `scalarSchemaFor(collection)`

Builds a Zod `z.object(...)` validator for only the non-`blocks` scalar fields of a `Collection`. Used internally by structured-output LLM prompts (`proposeEdit`) that edit scalar metadata separately from blocks.

#### Parameters

- `collection`: `Collection`

#### Returns

`z.ZodObject<any>`

---

### `blocksSchema()`

Builds a discriminated-union array Zod schema (`z.array(z.discriminatedUnion('_type', ...))`) covering all registered block types in `defineCms()`.

#### Returns

`z.ZodTypeAny`

---

### `aiBlocksSchema()`

Builds a union-free flat object array Zod schema covering all registered block types, formatted for LLM structured-output compatibility (`chat({ outputSchema })`). Every block field across all block types is represented as an optional property alongside a `_type` enum, automatically merging `select`/`multiselect` options and building field-level unions when identically named fields have different types across blocks.

#### Returns

`z.ZodTypeAny`

---

### `normalizeBlocks(raw)`

Reshapes an array of flat LLM-generated block objects (from `aiBlocksSchema()`) into valid `Array<Block>` records matching your block specs, coercing field values and filling defaults.

```ts
import { normalizeBlocks } from '@tanstack/cms-core'

const cleanBlocks = normalizeBlocks(rawAiOutput.blocks)
```

#### Parameters

- `raw`: `Array<Record<string, unknown>>` — Unnormalized flat block objects.

#### Returns

`Array<Block>`

---

### `emptyDoc(collection)`

Creates a new `Doc` record populated with default values (`field.defaultValue` or the type default) for every field in `collection`.

```ts
import { collections, emptyDoc } from '@tanstack/cms-core'

const draft = emptyDoc(collections().post)
```

#### Parameters

- `collection`: `Collection`

#### Returns

`Doc`

---

### `emptyBlock(type)`

Creates a new `Block` record of the given `_type` populated with default values for each field in its `BlockType` spec.

```ts
import { emptyBlock } from '@tanstack/cms-core'

const callout = emptyBlock('callout')
```

#### Parameters

- `type`: `string` — Registered block type key.

#### Returns

`Block`

---

## Operations Metadata

### `opSchemas`

Read-only array of operation metadata (`Array<OpSchema>`) describing all 12 CMS operations:

1. `list_collections` — List the content collections and the fields each one has.
2. `list_documents` — List documents, optionally filtered by `collection` and/or `locale`.
3. `read_document` — Read the full contents of one document by `collection` and `id`.
4. `create_document` — Propose creating a new document (staged for human approval in the review queue).
5. `update_document` — Propose updating an existing document (staged for human approval in the review queue).
6. `delete_document` — Propose deleting an existing document (staged for human approval in the review queue).
7. `unpublish_document` — Propose unpublishing a published document back to draft status (staged for human approval).
8. `search_documents` — Search and filter documents across one or all collections by text `query`, `locale`, `publishedOnly`, `limit`, and `offset`.
9. `list_revisions` — List the historical revision tree for a document, ordered newest revision first.
10. `restore_revision` — Propose restoring a previous revision of a document by revision ID or number (staged for human approval).
11. `schedule_document` — Propose scheduling a document to publish at an ISO 8601 `publishAt` timestamp, or clear an existing schedule (staged for human approval).
12. `list_translations` — List all locale variants (canonical document and linked translations) for a document.

Used to register `@tanstack/ai` tools for the Content Agent, HTTP MCP tools on `/api/mcp`, and `navigator.modelContext` WebMCP tools in the browser.

```ts
import { opSchemas } from '@tanstack/cms-core'

for (const op of opSchemas) {
  console.log(op.name, op.description)
}
```

---

## UI Components

### `<BlocksView />` & `<BlockView />`

`<BlocksView />` renders an array of `Block` items (`Array<Block> | undefined | null`) in a vertical stack, and `<BlockView />` renders a single `Block` on public routes and inside the interactive on-page editor. Resolution order:

1. **Custom `BlockType.component`** — If the block's registered `BlockType` in `defineCms()` defines a custom React `component`, `<BlockView />` renders `<CustomComponent block={block} onSelectField={onSelectField} />`.
2. **8 Built-in Block Types** — Renders themed views for `'hero'`, `'richText'`, `'image'`, `'cta'`, `'callout'`, `'code'`, `'columns'`, and `'embed'`.
3. **Schema-driven `GenericBlockView` Fallback** — Any other custom block type without a custom `component` automatically renders a themed `<section>` that inspects `blockType.fields` (rendering images via `MediaImg`, markdown/textarea fields via `ReactMarkdown`, booleans as `Yes`/`No`, and headings/text with click-to-edit support).

```tsx
import { BlockView, BlocksView } from '@tanstack/cms-core'

<BlocksView blocks={blocks} className="space-y-6" />

<BlockView
  block={block}
  onSelectField={(fieldName) => console.log('Clicked field:', fieldName)}
/>
```

#### `<BlocksView />` Props (`BlocksViewProps`)

- `blocks`: `Array<Block> | undefined | null` — Ordered block array to render.
- `className?`: `string` — Container class name (defaults to `'space-y-6'`).
- `onSelectBlockField?`: `(blockIndex: number, fieldName: string) => void` — Optional callback invoked when an admin clicks a field inside block `blockIndex`.
- `emptyFallback?`: `ReactNode` — Optional fallback node rendered when `blocks` is empty.

#### `<BlockView />` Props (`BlockViewProps`)

- `block`: `Block` — The block data object to render (keyed on `block._type`).
- `onSelectField?`: `(fieldName: string) => void` — Optional callback invoked when an authenticated admin clicks a specific field inside the block while holding `Ctrl` or `⌥ Option`.

---

### `<SiteShell />`, `<AdminShell />` & `<DocsLayout />`

Layout shell components exported from `@tanstack/cms-core` so custom routes in `src/routes/` can share the same header, navigation, theme tokens, and admin bar as built-in routes:

- **`<SiteShell nav={nav} actions={actions}>`** — Public site layout shell with sticky header, `theme.name` / `theme.tagline`, navigation items (`Array<NavItem>`), `<AuthHeaderSlot />`, and admin shortcut links (`Content`, `Review`, `Agent`).
- **`<AdminShell title={title} backTo={...} actions={...}>`** — Admin workspace shell used by `/content`, `/edit/$collection/$id`, `/agent`, and `/review`.
- **`<DocsLayout pages={pages} activeId={activeId} header={...} footer={...}>`** — Three-column documentation layout (`SiteShell` + ordered left sidebar + center article + right `"On this page"` table of contents).

---

### `<InteractivePageContent />`

Renders a block-based document (`/p/$id` or custom collection pages) together with the on-page AI editing floating toolbar, block reordering/insertion/deletion controls, block-level AI popover, field-level AI popover, and inline AI image studio (when the current user has `isAdmin: true`).

```tsx
import { InteractivePageContent } from '@tanstack/cms-core'

<InteractivePageContent id={pageId} doc={pageDoc} collection="page" />
```

#### Props

- `id`: `string` — Document ID in the target collection.
- `doc`: `Doc` — The loaded document object.
- `collection?`: `string` — Collection name (defaults to `'page'`).

---

### `<InteractivePostContent />`

Renders a scalar/Markdown post document (`/post/$id`) with modifier-assisted (`Ctrl` or `⌥ Option` + click) field selection, inline Markdown editing, and an inline AI prompt bar when the current user has `isAdmin: true`.

```tsx
import { InteractivePostContent } from '@tanstack/cms-core'

<InteractivePostContent id={postId} doc={postDoc} />
```

#### Props

- `id`: `string` — Document ID in the `post` collection.
- `doc`: `Doc` — The loaded post document.

---

### `<MarkdownEditor />`

Full-featured GitHub-Flavored Markdown editor with formatting toolbar, Write / Split / Preview modes, smart list continuation, and an inline `✨ Ask AI` writing assistant (`editFieldWithAi`).

```tsx
import { MarkdownEditor } from '@tanstack/cms-core'

<MarkdownEditor
  value={markdown}
  onChange={setMarkdown}
  defaultMode="split"
  rows={10}
/>
```

#### Props (`MarkdownEditorProps`)

- `value`: `string` — Current Markdown string.
- `onChange`: `(markdown: string) => void` — Called whenever the document changes.
- `placeholder?`: `string` — Placeholder text when empty.
- `rows?`: `number` — Minimum editor rows (default `10`).
- `defaultMode?`: `'write' | 'split' | 'preview'` — Initial editing mode (default `'split'`).
- `label?`: `string` — Field label passed to the inline AI assistant.
- `fieldName?`: `string` — Field name passed to the inline AI assistant.
- `contextTitle?`: `string` — Document title for AI context.
- `enableAi?`: `boolean` — Whether to show the `✨ Ask AI` button (default `true`).
- `initialShowAi?`: `boolean` — Open the AI instruction bar automatically on mount.
- `onSave?`: `() => void` — Optional save callback rendered in the editor footer (used by inline editing).
- `onCancel?`: `() => void` — Optional cancel callback rendered in the editor footer.
- `saving?`: `boolean` — Whether an inline save is currently in flight.
- `changed?`: `boolean` — Whether the current value differs from the committed value.
- `autoFocus?`: `boolean` — Focus the textarea on mount.
- `compact?`: `boolean` — Use compact toolbar padding.

---

### `<MediaImg />`

Renders an `<img>` element that automatically resolves `/api/media/<id>` URLs and handles empty image placeholders gracefully.

```tsx
import { MediaImg } from '@tanstack/cms-core'

<MediaImg src={String(doc.hero ?? '')} alt={String(doc.title ?? '')} />
```

---

### `<WebMcpBadge />`

Client component mounted in the root header that registers all 12 `opSchemas` on `navigator.modelContext` (if available in the user's browser) and displays a live status badge (`WebMCP active · 12 tools`).

---

## Authentication

### `<CmsAuthProvider />`

React context provider that supplies the resolved `CmsSession` to the component tree.

```tsx
import { CmsAuthProvider } from '@tanstack/cms-core'

<CmsAuthProvider initialSession={session}>
  {children}
</CmsAuthProvider>
```

---

### `useCmsAuth()`

Hook returning the active `CmsSession` (`{ isAuthenticated, isAdmin, user }`) plus a `setSession` updater for client-side persona switching.

```tsx
import { useCmsAuth } from '@tanstack/cms-core'

const { user, isAuthenticated, isAdmin, setSession } = useCmsAuth()
```

#### Returns

`CmsSession & { setSession: (next: CmsSession) => void }`

---

### `<AuthHeaderSlot />`

Renders the configured `auth.HeaderControl` component (if present) in `SiteShell` or `AdminShell`.

---

### `createMockAuth(options?)`

Creates a cookie-backed mock `CmsAuthConfig` with an interactive modal `<dialog>` persona switcher (`Unauthenticated`, `Customer`, `Administrator`) in the header.

```ts
import { createMockAuth } from '@tanstack/cms-core'

const auth = createMockAuth({ defaultRole: 'admin' })
```

#### Parameters

- `options?`: `CreateMockAuthOptions`
  - `defaultRole?`: `'unauthenticated' | 'customer' | 'admin'` (default `'admin'`)
  - `cookieName?`: `string` (default `'cms_mock_role'`)
  - `personas?`: `Array<MockPersona>` (defaults to `DEFAULT_MOCK_PERSONAS`)

#### Returns

`CmsAuthConfig`

---

### `normalizeSession(input)`

Normalizes a `CmsSession | CmsUser | null | undefined` into a full `CmsSession` (`{ isAuthenticated, isAdmin, user }`). Also exports `DEFAULT_UNCONFIGURED_SESSION` and `UNAUTHENTICATED_SESSION`.

---

## Types

### `CmsConfig`, `CmsAiConfig`, `CmsMcpConfig` & `Register`

```ts
interface CmsAiConfig {
  /** Optional factory returning a `@tanstack/ai` text adapter (e.g. OpenAI, Anthropic, Gemini, Ollama). */
  textAdapter?: () => unknown
  /** Optional factory returning a `@tanstack/ai` image adapter. */
  imageAdapter?: () => unknown
}

interface CmsMcpConfig {
  /** Optional Bearer token / API key required on `/api/mcp` requests. */
  apiKey?: string
  /** If true, `/api/mcp` requires an authenticated admin session or valid Bearer token. */
  requireAuth?: boolean
}

interface CmsConfig {
  /** Content collections, keyed by name (e.g. `page`, `post`). */
  collections: Record<string, Collection>
  /** The block palette available to `blocks` fields. */
  blockTypes: Array<BlockType>
  /** Directory for the SQLite store (`cms.db`) + uploaded media (`uploads/`). Defaults to `.data`. */
  dataDir?: string
  /** Optional initial content, written on first run when no store exists. */
  seed?: SeedStore
  /** Optional public-site theme (branding + colors + layout family). */
  theme?: CmsTheme
  /** Optional pluggable authentication & authorization provider. */
  auth?: CmsAuthConfig
  /** Optional `@tanstack/ai` text and image adapter configuration. */
  ai?: CmsAiConfig
  /** Optional MCP server security configuration. */
  mcp?: CmsMcpConfig
}

/** Module augmentation target for end-to-end CMS type registration. */
interface Register {
  // Users can augment: cms: typeof cms
}
```

### `Collection` & `CollectionHooks`

```ts
interface CollectionHooks {
  beforeChange?: (args: {
    doc: Doc
    id: string
    operation: 'create' | 'update'
    actor: string
  }) => Doc | void
  afterChange?: (args: {
    doc: Doc
    id: string
    operation: 'create' | 'update'
    actor: string
  }) => void
  afterRead?: (args: { doc: Doc; id: string }) => Doc | void
  beforeDelete?: (args: { id: string; actor: string }) => void
}

interface Collection {
  name: string
  label: string
  /** Field used as the row title in lists. */
  titleField: string
  /** Optional field name used for URL slugs (falls back to a field named `slug`). */
  slugField?: string
  /** Optional field name used for the block array body (falls back to the first `blocks` field). */
  blocksField?: string
  /** Optional field name used for the featured image (falls back to the first `image` field). */
  imageField?: string
  /** If true, this collection represents a single global document. */
  isSingleton?: boolean
  /** Optional lifecycle hooks triggered on document operations. */
  hooks?: CollectionHooks
  fields: Array<Field>
}
```

### `Field`, `FieldType` & `FieldOption`

```ts
type FieldType =
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'number'
  | 'boolean'
  | 'image'
  | 'blocks'
  | 'select'
  | 'multiselect'
  | 'relation'
  | 'date'
  | 'datetime'
  | 'json'

type FieldOption = string | { value: string; label: string }

interface NormalizedFieldOption {
  value: string
  label: string
}

interface Field {
  name: string
  label: string
  type: FieldType
  /** Allowed options for `select` and `multiselect` fields. */
  options?: ReadonlyArray<FieldOption>
  /** Target collection name for `relation` fields. */
  collection?: string
  /** If true on a `relation` field, stores an array of target document IDs. */
  many?: boolean
  /** Whether the field is required. When explicitly `false`, scalar fields become optional with a default. */
  required?: boolean
  /** Explicit default value for new documents/blocks. */
  defaultValue?: JsonValue
  /** Optional description appended to the schema description for forms and AI tools. */
  description?: string
}
```

### `BlockType` & `Block`

```ts
type Block = { _type: string } & { [key: string]: JsonValue }

interface BlockType {
  type: string
  label: string
  fields: Array<Field>
  /** Optional custom React block renderer component. */
  component?: (props: {
    block: Block
    onSelectField?: (fieldName: string) => void
  }) => unknown
}
```

### `SystemMetadata`, `InferFieldValue`, `InferDoc` & `InferBlock`

```ts
interface SystemMetadata {
  published?: boolean
  slug?: string
  publishAt?: string
  locale?: string
  translationOf?: string
  translations?: Record<string, string>
  _revision?: number
  _updatedAt?: string
}

type InferFieldValue<TField extends Field> = /* maps FieldType to string | number | boolean | Array<string> | Array<Block> | JsonValue */

type InferDoc<TCollection extends Collection> = {
  [F in TCollection['fields'][number] as F['name']]: InferFieldValue<F>
} & SystemMetadata

type InferBlock<TBlock extends BlockType> = {
  _type: TBlock['type']
} & {
  [F in TBlock['fields'][number] as F['name']]: InferFieldValue<F>
}
```

### `CmsSession` & `CmsUser`

```ts
interface CmsUser {
  id: string
  name?: string
  email?: string
  role?: string
  isAdmin: boolean
}

interface CmsSession {
  isAuthenticated: boolean
  isAdmin: boolean
  user: CmsUser | null
}
```
