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

Registers the application's CMS configuration in `globalThis` (so it survives Vite HMR reloads) and returns the configuration object.

```ts
import { defineCms } from '@tanstack/cms-core'

export default defineCms({
  siteTitle: 'Acme Docs',
  collections: { /* ... */ },
  blocks: [ /* ... */ ],
})
```

#### Parameters

- `config`: `CmsConfig` — The site title, collections, block palette, theme tokens, seed data, and authentication provider.

#### Returns

`CmsConfig` — The registered configuration object.

---

### `getCmsConfig()`

Returns the currently registered `CmsConfig`. Throws an error if `defineCms()` has not been called yet.

```ts
import { getCmsConfig } from '@tanstack/cms-core'

const config = getCmsConfig()
console.log(config.siteTitle)
```

#### Returns

`CmsConfig`

---

## Theme Utilities

### `getTheme()`

Resolves the active theme from `getCmsConfig().theme`, merging custom light and dark token maps on top of `DEFAULT_TOKENS`.

```ts
import { getTheme } from '@tanstack/cms-core'

const theme = getTheme()
// { variant: 'docs', tokens: { ... }, darkTokens: { ... }, rawCss: undefined }
```

#### Returns

`ResolvedTheme`

---

### `themeCss(theme)`

Generates a CSS stylesheet string with `:root` custom properties, `@media (prefers-color-scheme: dark)` overrides, `[data-theme="dark"]` / `[data-theme="light"]` selectors, and any `rawCss` configured on the theme.

```ts
import { getTheme, themeCss } from '@tanstack/cms-core'

const cssText = themeCss(getTheme())
```

#### Parameters

- `theme`: `ResolvedTheme` — Typically the return value of `getTheme()`.

#### Returns

`string` — Complete CSS stylesheet text ready to inject into a `<style>` tag.

---

### `DEFAULT_TOKENS`

Default light-mode CSS custom property map (`Record<string, string>`) used as the baseline before merging `theme.tokens`.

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

Returns the array of block definitions registered in `defineCms()` (or an empty array if none were configured).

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

### `schemaFor(collection)`

Builds a full Zod `z.object(...)` validator for a `Collection`, including a validated `blocks` array when the collection includes a `'blocks'` field.

```ts
import { collections, schemaFor } from '@tanstack/cms-core'

const postSchema = schemaFor(collections().posts)
const parsed = postSchema.parse(rawInput)
```

#### Parameters

- `collection`: `Collection` — Collection definition to build a Zod schema for.

#### Returns

`z.ZodObject<any>`

---

### `scalarSchemaFor(collection)`

Builds a Zod `z.object(...)` validator for only the non-`blocks` scalar fields of a `Collection`. Used internally by structured-output LLM prompts that edit scalar metadata separately from blocks.

#### Parameters

- `collection`: `Collection`

#### Returns

`z.ZodObject<any>`

---

### `blocksSchema()`

Builds a discriminated-union Zod schema (`z.discriminatedUnion('type', ...)`) covering all registered block types in `defineCms()`.

#### Returns

`z.ZodTypeAny`

---

### `aiBlocksSchema()`

Builds a flat union-struct Zod schema covering all registered block types, formatted for LLM structured-output compatibility (`text({ outputSchema })`). Every block field across all block types is represented as a nullable property alongside a `type` enum.

#### Returns

`z.ZodObject<any>`

---

### `normalizeBlocks(raw)`

Cleans an array of raw LLM-generated block objects (which may include `null` fields from `aiBlocksSchema()`) into valid `Array<Block>` records matching your block specs.

```ts
import { normalizeBlocks } from '@tanstack/cms-core'

const cleanBlocks = normalizeBlocks(rawAiOutput.blocks)
```

#### Parameters

- `raw`: `Array<Record<string, unknown>>` — Unnormalized block objects.

#### Returns

`Array<Block>`

---

### `emptyDoc(collection)`

Creates a new `Doc` record populated with sensible default values for every field in `collection`.

```ts
import { collections, emptyDoc } from '@tanstack/cms-core'

const draft = emptyDoc(collections().posts)
```

#### Parameters

- `collection`: `Collection`

#### Returns

`Doc`

---

### `emptyBlock(type)`

Creates a new `Block` record of the given `type` populated with empty default values for each field in its `BlockType` spec. Throws an error if `type` is not registered.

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

Read-only array of operation metadata (`Array<OpSchema>`) describing all 8 CMS operations (`list_collections`, `list_documents`, `get_document`, `propose_create`, `propose_update`, `list_pending`, `approve_change`, `reject_change`). Used to register `navigator.modelContext` WebMCP tools in the browser and MCP tools on the server.

```ts
import { opSchemas } from '@tanstack/cms-core'

for (const op of opSchemas) {
  console.log(op.name, op.description)
}
```

---

## UI Components

### `<BlockView />`

Renders a single `Block` using its matching themed view (`hero`, `prose`, `featureGrid`, `callout`, `cta`, `image`) or a generic fallback `<section>` for custom block types.

```tsx
import { BlockView } from '@tanstack/cms-core'

<BlockView
  block={block}
  onSelectField={(fieldName) => console.log('Clicked field:', fieldName)}
/>
```

#### Props

- `block`: `Block` — The block data object to render.
- `onSelectField?`: `(fieldName: string) => void` — Optional callback invoked when an authenticated editor clicks a specific field inside the block.

---

### `<InteractivePageContent />`

Renders a block-based page document (`/p/$id`) together with the on-page AI editing floating toolbar, block reordering controls, block-level AI popover, field-level AI popover, and inline AI image studio (when the current user has `canEdit: true`).

```tsx
import { InteractivePageContent } from '@tanstack/cms-core'

<InteractivePageContent id={pageId} doc={pageDoc} />
```

#### Props

- `id`: `string` — Document ID in the `pages` collection.
- `doc`: `Record<string, unknown>` — The loaded page document.

---

### `<InteractivePostContent />`

Renders a scalar/Markdown post document (`/post/$id`) with click-to-edit field selection and an inline AI prompt popover when the current user has `canEdit: true`.

```tsx
import { InteractivePostContent } from '@tanstack/cms-core'

<InteractivePostContent id={postId} doc={postDoc} />
```

#### Props

- `id`: `string` — Document ID in the `posts` collection.
- `doc`: `Record<string, unknown>` — The loaded post document.

---

### `<MarkdownEditor />`

Rich-text and raw Markdown dual-mode editor powered by TipTap (`@tiptap/react`, `StarterKit`, `@tiptap/markdown`, and `Image`).

```tsx
import { MarkdownEditor } from '@tanstack/cms-core'

<MarkdownEditor
  value={markdown}
  onChange={setMarkdown}
  defaultMode="wysiwyg"
  minHeight={280}
/>
```

#### Props (`MarkdownEditorProps`)

- `value`: `string` — Current Markdown string.
- `onChange`: `(markdown: string) => void` — Called whenever the document changes in either WYSIWYG or raw Markdown mode.
- `placeholder?`: `string` — Placeholder text when empty.
- `minHeight?`: `number` — Minimum editor height in pixels (default `220`).
- `defaultMode?`: `'wysiwyg' | 'markdown'` — Initial editing mode (default `'wysiwyg'`).

---

### `<MediaImg />`

Renders an `<img>` element that automatically resolves `/api/media/<name>` URLs and handles empty image placeholders gracefully.

```tsx
import { MediaImg } from '@tanstack/cms-core'

<MediaImg src={String(doc.cover ?? '')} alt={String(doc.title ?? '')} />
```

---

### `<WebMcpBadge />`

Client component mounted in the root header that registers all `opSchemas` on `navigator.modelContext` (if available in the user's browser) and displays a live status badge (`WebMCP ready (8 tools)` or `WebMCP unavailable`).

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

Hook returning the active `CmsSession` plus a `setSession` updater for client-side persona switching.

```tsx
import { useCmsAuth } from '@tanstack/cms-core'

const { user, canEdit, canApprove, setSession } = useCmsAuth()
```

#### Returns

`CmsSession & { setSession: (session: CmsSession) => void }`

---

### `<AuthHeaderSlot />`

Renders the custom `auth.HeaderSlot` component if configured, or the current user badge (`user.name` and `user.role`) if authenticated.

---

### `createMockAuth(options?)`

Creates a cookie-backed mock `CmsAuthConfig` with an interactive persona switcher (`Admin`, `Editor`, `Signed out`) in the top navigation bar.

```ts
import { createMockAuth } from '@tanstack/cms-core'

const auth = createMockAuth({ defaultRole: 'admin' })
```

#### Parameters

- `options?`: `CreateMockAuthOptions`
  - `defaultRole?`: `'admin' | 'editor' | 'anon'` (default `'admin'`)
  - `personas?`: `Partial<Record<MockRoleKey, MockPersona>>`
  - `cookieName?`: `string` (default `'cms_mock_role'`)

#### Returns

`CmsAuthConfig`

---

### `normalizeSession(input)`

Normalizes a partial session object (`Partial<CmsSession> | null | undefined`) into a full `CmsSession` with boolean `canEdit` and `canApprove` flags.

---

## Types

### `CmsConfig`

```ts
interface CmsConfig {
  siteTitle: string
  collections: Record<string, Collection>
  blocks?: Array<BlockType>
  seed?: SeedStore
  theme?: CmsTheme
  auth?: CmsAuthConfig
}
```

### `Collection`

```ts
interface Collection {
  label: string
  slugField: string
  titleField: string
  fields: Record<string, Field>
}
```

### `Field` & `FieldType`

```ts
type FieldType = 'string' | 'text' | 'markdown' | 'enum' | 'tags' | 'blocks' | 'image'

interface Field {
  type: FieldType
  label: string
  required?: boolean
  options?: Array<string>
  hint?: string
}
```

### `BlockType` & `Block`

```ts
interface BlockType {
  type: string
  label: string
  hint?: string
  fields: Record<string, Omit<Field, 'type'> & { type: Exclude<FieldType, 'blocks'> }>
}

type Block = {
  type: string
  [field: string]: JsonValue
}
```

### `CmsSession` & `CmsUser`

```ts
interface CmsUser {
  id: string
  name: string
  email?: string
  avatarUrl?: string
  role?: string
}

interface CmsSession {
  user: CmsUser | null
  canEdit: boolean
  canApprove: boolean
}
```
