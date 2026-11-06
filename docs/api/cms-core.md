---
title: "@tanstack/cms-core"
id: api-cms-core
order: 1
description: "API reference for @tanstack/cms-core: defineCms, the light /definition entry, and the config types, theme and SEO helpers, the schema and field system, the operation registry, the auth contract, roles and permissions, structured errors, plus the /storage and /media entry points."
keywords:
  - tanstack cms
  - api reference
  - "@tanstack/cms-core"
  - defineCms
  - defineCmsDefinition
  - CmsConfig
  - schemaFor
  - cmsHead
  - CmsError
  - createSqliteStorage
  - createLocalMedia
---

`@tanstack/cms-core` is the framework-agnostic engine. It has five entry points:

| Entry point | Environment | Contents |
| --- | --- | --- |
| `@tanstack/cms-core` | client and server | Config, schema and fields, theme, SEO head helpers, roles and permissions, errors (this page). |
| `@tanstack/cms-core/definition` | anywhere, including `vite.config.ts` | `defineCmsDefinition()`, the light CMS definition, and the CMS route keys ([below](#the-cms-definition-definecmsdefinition)). |
| `@tanstack/cms-core/server` | server only | Store, workflow, media, SEO files, webhooks, transfer, auth guards. See [`@tanstack/cms-core/server`](./cms-core-server). |
| `@tanstack/cms-core/storage` | config-safe | `StorageAdapter` contract, `createSqliteStorage()`, and the SQL adapter kit ([below](#tanstackcms-corestorage)). |
| `@tanstack/cms-core/media` | config-safe | `MediaAdapter` contract and `createLocalMedia()` ([below](#tanstackcms-coremedia)). |

`/storage/conformance` and `/media/conformance` export test suites for custom adapters (see [Adapters](./adapters#writing-a-custom-adapter)). React components live in [`@tanstack/cms-ui-react`](./cms-ui-react).

---

## Configuration

### `defineCms(config)`

```ts
function defineCms<const TConfig extends CmsConfig>(
  config: TConfig,
): WithPlugins<TConfig>
```

Registers the app's CMS config and returns it resolved, with literal types preserved: `collections` becomes a map keyed by each collection's `name` (plugin collections and the built-in `asset` collection included), so `cms.collections.post` is typed. Call it once, in a module the router imports (by convention `src/cms.config.ts`), so the config is registered on both the server and the client before any loader runs.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createSqliteStorage } from '@tanstack/cms-core/storage'
import { createLocalMedia } from '@tanstack/cms-core/media'

export const cms = defineCms({
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      bodyField: 'body',
      path: (_doc, id) => `/post/${id}`,
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'body', label: 'Body', type: 'markdown' },
      ],
    },
  ],
  blockTypes: [],
  dataDir: '.data',
  theme: { name: 'Acme', variant: 'blog' },
  roles: { reviewer: ['content.read', 'review.decide'] },
  storage: createSqliteStorage({ path: '.data/cms.db' }),
  media: createLocalMedia({ dir: '.data/uploads' }),
  uploads: { maxBytes: 5 * 1024 * 1024, allowSvg: false },
  security: {
    allowedOrigins: ['https://admin.example.com'],
    rateLimits: { ai: { limit: 10, windowMs: 60_000 }, mcp: false },
  },
  seo: { siteUrl: 'https://example.com', robots: { disallow: ['/drafts'] } },
  webhooks: [
    {
      url: 'https://api.example.com/hooks/cms',
      events: ['document.published', 'document.updated', 'document.unpublished', 'document.deleted'],
      collections: ['post'],
      secret: () => process.env.CMS_WEBHOOK_SECRET,
    },
  ],
  admin: { basePath: '/admin', locale: 'de', messages: { 'nav.content': 'Inhalte' } },
})
```

`cms.config.ts` is bundled for the browser too. Read secrets lazily inside functions (AI adapter factories, webhook `url`/`secret` functions), never at module top level.

### The CMS definition: `defineCmsDefinition()`

**The recommended shape for new apps.** Split the CMS into a light definition and the runtime config that extends it:

- `src/cms.definition.ts` holds what routing and build tooling need: `collections`, `admin`, and `plugins`. It and its collection modules import only `@tanstack/cms-core/definition`, so `vite.config.ts` can import it without loading auth, storage, AI, ops, or event handlers.
- `src/cms.config.ts` calls `defineCms(definition, runtime)` with everything else. Nothing is repeated.

```ts
// src/collections.ts
import { defineCollection, seoField } from '@tanstack/cms-core/definition'

export const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }, seoField()],
})
```

```ts
// src/cms.definition.ts
import { defineCmsDefinition } from '@tanstack/cms-core/definition'
import { post, author } from './collections'

export const definition = defineCmsDefinition({
  collections: [post, author],
  admin: { basePath: '/admin' },
})
```

```ts
// src/cms.config.ts
import { defineCms } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {
  blockTypes: [],
  auth,
  storage,
  ai,
  ops,
  eventHandlers,
  seed,
})
```

```ts
function defineCmsDefinition<const TConfig extends CmsDefinitionConfig>(
  config: TConfig,
): CmsDefinition<TConfig>

function defineCms<const TDefinition, const TRuntime extends CmsRuntimeConfig>(
  definition: CmsDefinition<TDefinition>,
  runtime: TRuntime,
): WithPlugins<DefinedCmsConfig<TDefinition, TRuntime>>
```

`defineCmsDefinition` throws on the same collection and plugin name clashes as `defineCms`. The runtime config is every `CmsConfig` option except `admin`, plus two keys that attach to the definition rather than repeat it:

- **`collections`** is an object keyed by collection name, not an array. Each entry attaches the collection's server-bound half — `hooks`, `access`, and `storage` — to the collection the definition (or one of its plugins) declares. Hooks are typed from that collection's fields. An unknown name, any other key (`fields`, `label`, …), or a hook or rule the definition already sets throws. Collections the runtime doesn't name are used as declared.
- **`plugins`** lists the plugins with runtimes (`definePlugin({ definition, runtime })`). Each one replaces the definition's plugin of the same name. A plugin without collections or routes may appear only here; one that has them must also be in the definition.

`defineCms(definition, runtime)` otherwise resolves exactly the config `defineCms({ ...definitionConfig, ...runtime })` would, and `createCms(definition, runtime)` builds an instance the same way. `defineCms(config)` with one config keeps working, and is fine for an app whose config is already light.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { defineCmsDefinition } from '@tanstack/cms-core/definition'

const definition = defineCmsDefinition({
  collections: [
    {
      name: 'report',
      label: 'Reports',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
    },
  ],
})

export const cms = defineCms(definition, {
  blockTypes: [],
  collections: {
    report: {
      // Server-only code (a database, secrets) belongs here, not in the definition.
      access: { read: ({ session }) => session.isAuthenticated },
      hooks: {
        afterChange: ({ doc }) => {
          console.log(`saved ${doc.title}`)
        },
      },
    },
  },
})
```

The definition's accessors are derived from it, never written by hand, and return the same frozen values on every call:

| Accessor | Returns |
| --- | --- |
| `adminBasePath()` | The normalized `admin.basePath`: `''` or `/segment` without a trailing slash. |
| `collections()` | `{ name, publicPrefix? }` for each app and plugin collection, in order. `publicPrefix` is normalized (`'/docs'`, or `''` for the site root) and present only when the collection sets one; `createRoutes()` mounts a [catch-all](./routes-and-endpoints#collection-routes) for each. Two collections with the same prefix throw. |
| `pluginRoutes()` | `{ routes, adminRoutes }`, each entry `{ plugin, route }`: the plugins' route nodes, tagged with the plugin name. |
| `routeKeys()` | Every CMS route key (`index`, `content`, `edit`, `review`, `apiV1`, …). The list is `CMS_ROUTE_KEYS`, grouped by surface (`public`, `admin`, `api`); `CmsRouteKey` is its union. |

`definition.config` is the config as written. `isCmsDefinition(value)` tells a definition apart from a config.

`@tanstack/cms-core/definition` also exports the pure authoring helpers, so collection modules never need the package root: `defineCollection`, `defineInterfaceCollection`, `defineBlock`, `defineFieldType`, `definePluginDefinition`, `seoField`, `assetField`, `redirectsCollection`, `isSafeRedirectTarget`, `isBuiltInFieldType`, and `normalizePublicPrefix`. These are the same functions the root exports. The entry also exports the types collections use, including `Collection`, `Field`, `BlockType`, `InferDoc`, `CollectionAccess`, `FieldAccess`, `CmsPluginDefinition`, `LocatorStrategy`, and `LocatorInput`. `definePlugin` stays root-only, because a plugin's runtime half carries ops and event handlers.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { defineCmsDefinition } from '@tanstack/cms-core/definition'

const definition = defineCmsDefinition({
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
    },
  ],
  admin: { basePath: '/admin' },
})

definition.adminBasePath() // '/admin'
definition.collections() // [{ name: 'post' }]

export const cms = defineCms(definition, { blockTypes: [], dataDir: '.data' })
cms.collections.post.label // 'Posts'
```

`pnpm test:definitions` (`scripts/verify-definitions.ts`) loads every `cms.definition.ts` under `app/`, `starters/`, and `examples/` in plain Node and reports any import of `react`, `react-dom`, a `.tsx` file, `@tanstack/react-start`, `@tanstack/react-router`, the `@tanstack/cms-ui-react` root, the `@tanstack/cms-core` root (Vite loads `vite.config.ts` in plain Node, which can't load it from workspace source), `@tanstack/cms-core/server`, or a `*.server.*` file. Collection modules a definition imports use `@tanstack/cms-core/definition` too. It also scaffolds what `tanstack-cms init` and a code-mode `tanstack-cms skill add` write and checks those definitions. It fails CI on any violation; `tsx scripts/verify-definitions.ts` without `--strict` only reports.

### `getCmsConfig()`

```ts
function getCmsConfig(): ResolvedCmsConfig
```

Returns the registered config, resolved: `collections` is keyed by name. Throws if `defineCms()` has not run.

### `adminBasePath()` and `adminPath(path)`

```ts
function adminBasePath(): string
function adminPath<TPath extends string>(path: TPath): `${RegisteredAdminBasePath}${TPath}`
```

`adminBasePath()` returns the normalized `admin.basePath` (`''` or `/segment` without a trailing slash). `adminPath('/content')` prefixes an admin route path with it; with a registered config the result is typed as a literal, so it works with typed router links.

```ts validate=type
import { adminPath } from '@tanstack/cms-core'

const href = adminPath('/edit/$collection/$id') // '/admin/edit/$collection/$id' with basePath '/admin'
```

### `CmsConfig`

| Option | Type | Description |
| --- | --- | --- |
| `collections` | `ReadonlyArray<Collection>` | Content collections. Each is addressed by its `name`, which must be unique (a repeat, including one from a plugin, throws). |
| `blockTypes` | `Array<BlockType>` | Block palette for `blocks` fields. |
| `dataDir?` | `string` | Directory for the default SQLite file and uploads. Default `$CMS_DATA_DIR`, then `<cwd>/.data`. |
| `seed?` | `SeedStore` | Initial documents, written when the store is empty (or by `tanstack-cms seed`). |
| `theme?` | `CmsTheme` | Public-site branding, tokens, and layout variant. |
| `auth?` | `CmsAuthConfig` | Authentication provider. |
| `roles?` | `Record<string, ReadonlyArray<Permission>>` | Custom roles, or overrides of the built-in ones. |
| `dev?` | `boolean` | Treat every request as a local admin when no `auth` is configured. Default: true only when `NODE_ENV` is `development` or `test`. Anywhere else (including an unset `NODE_ENV`) without `auth`, admin access is disabled unless this is `true`. |
| `ai?` | `CmsAiConfig` | AI adapters. Without them AI features are hidden. |
| `mcp?` | `CmsMcpConfig` | `/api/mcp` access settings. |
| `storage?` | `StorageAdapter` | Persistence backend. Default `createSqliteStorage()` at `<dataDir>/cms.db`. |
| `media?` | `MediaAdapter` | Media byte store. Default `createLocalMedia()` at `<dataDir>/uploads`. |
| `uploads?` | `CmsUploadsConfig` | Upload size limit and SVG policy. |
| `security?` | `CmsSecurityConfig` | CSRF origins, rate limits, JSON body limit. |
| `seo?` | `CmsSeoConfig` | Sitemap, robots.txt, redirects. |
| `webhooks?` | `Array<CmsWebhook>` | Outgoing lifecycle webhooks. |
| `admin?` | `CmsAdminConfig` | Admin base path, locale, and strings. |
| `i18n?` | `CmsI18nConfig` | Content locales (see [`CmsI18nConfig`](#cmsi18nconfig)). |
| `logger?` | `CmsLogger` | `{ info?, warn, error }` (console-compatible; pino and winston fit) for failures the server handles itself: webhook deliveries, AI adapter and auth setup warnings, and unexpected API errors (logged with the request id). Default `console`. `cmsLogger()` returns the active one. |
| `plugins?` | `Array<CmsPlugin>` | Bundles of collections, block types, field types, ops, admin nav, and event hooks (see [Plugins](#plugins)). |

When no `storage` is configured and `<dataDir>/cms.json` exists from an older install, it is imported once on first run.

### `CmsTheme` and `CmsVariant`

```ts
type CmsVariant = 'default' | 'docs' | 'blog'

interface CmsTheme {
  name?: string // default 'TanStack CMS'
  tagline?: string
  variant?: CmsVariant // default 'default'
  footer?: string
  tokens?: Record<string, string> // keys without the `--cms-` prefix
  fontLinks?: Array<string>
}
```

See [Theming & Layout Variants](../schema/theming-and-variants).

### `CmsAiConfig`

```ts
interface CmsAiConfig {
  textAdapter?: () => unknown // a @tanstack/ai text adapter, sync or async; null = not configured
  imageAdapter?: () => unknown // a @tanstack/ai image adapter that accepts an input image for edits
  agentInstructions?: string | ((ctx: CmsOpContext) => string | Promise<string>) // server-only app context for customer chat
}
```

There is no built-in provider: API keys in the environment do nothing on their own. Factories run on the server only, so load the provider SDK inside them:

```ts
defineCms({
  // …
  ai: {
    textAdapter: async () => {
      if (!process.env.ANTHROPIC_API_KEY) return null
      const { anthropicText } = await import('@tanstack/ai-anthropic')
      return anthropicText('claude-sonnet-4-6')
    },
    imageAdapter: async () => {
      if (!process.env.GEMINI_API_KEY) return null
      const { geminiImage } = await import('@tanstack/ai-gemini')
      return geminiImage('gemini-2.5-flash-image')
    },
  },
})
```

`agentInstructions` extends the content agent prompt with application-specific
workflow rules and current metadata. Keep its callback server-only. Registered
`agent` operations remain the capability boundary; instructions do not grant access.

Without an adapter, AI controls are hidden (`session.ai.text` / `session.ai.image` are false) and the AI operations answer `NOT_CONFIGURED` (501).

### `CmsMcpConfig`

```ts
interface CmsMcpConfig {
  apiKey?: string // shared key for /api/mcp. Also read from CMS_MCP_API_KEY
  apiKeyRole?: string // role the shared key acts as. Default 'author'
  requireAuth?: boolean // false opens /api/mcp to anyone (read + staged writes); not recommended
}
```

The recommended way to authorize MCP clients is a per-client API key (see [`createApiKey`](./cms-core-server#auth-guards-and-api-keys)). See [HTTP MCP Server](../mcp/http-mcp-server).

### `CmsUploadsConfig`

| Option | Default | Description |
| --- | --- | --- |
| `maxBytes?` | 10 MiB | Largest accepted upload. |
| `allowSvg?` | `true` | Accept SVG uploads. SVGs are sanitized (scripts, event handlers, and external references removed) and served with a restrictive CSP. |

### `CmsSecurityConfig`, `CmsRateLimit`, `RateLimitStore`

```ts
interface CmsRateLimit {
  limit: number // requests per window
  windowMs: number
}

interface RateLimitStore {
  hit: (key: string, windowMs: number) => number | Promise<number> // returns the count in the window
}
```

| Option | Default | Description |
| --- | --- | --- |
| `allowedOrigins?` | `[]` | Extra origins allowed to make cookie-authenticated writes. Same-origin is always allowed. |
| `disableCsrfCheck?` | `false` | Turn off the origin check (not recommended). |
| `trustForwardedHost?` | `false` | Accept `X-Forwarded-Host` as the site host in the origin check (behind a proxy that rewrites `Host`). |
| `clientIp?` | forwarded headers | `(request) => string \| null \| undefined`: the IP rate limits count against when there is no API key or user. |
| `rateLimits?` | ai 30/min, upload 60/min, mcp 300/min, auth 20/min, transform 120/min | Per-client limits, keyed by API key, user, or IP. Set a bucket to `false` to disable it. `auth` counts failed API key attempts; `transform` counts uncached image transforms. |
| `rateLimitStore?` | in-memory | Shared counter store (Redis, etc.). The default is per process, so use a shared store when running several instances. |
| `maxJsonBytes?` | 4 MiB | Largest JSON request body the HTTP API accepts. |
| `eventStreams?` | `{ max: 1000, perClient: 10 }` | Open `/api/cms/v1/events` streams allowed per instance and per client. |

### `CmsSeoConfig`

| Option | Default | Description |
| --- | --- | --- |
| `siteUrl?` | request origin | Absolute origin for sitemap and robots URLs. |
| `sitemap?` | `true` | Serve `/sitemap.xml`. |
| `robots?` | — | A full `robots.txt` body, or `{ disallow: string[] }` added to the defaults. |
| `redirectsCollection?` | `'redirect'` | Collection holding redirects (see `redirectsCollection()`). |

### `CmsWebhook` and `CmsWebhookEvent`

```ts
type CmsContentEvent =
  | 'document.created'
  | 'document.updated'
  | 'document.published'
  | 'document.unpublished'
  | 'document.deleted'
/** @deprecated aliases, removed in phase 6 */
type CmsEventAlias = 'publish' | 'unpublish' | 'delete' | 'change' | 'update'
type CmsWebhookEvent = CmsContentEvent | CmsEventAlias

interface CmsWebhook {
  url: string | (() => string | undefined)
  events?: Array<CmsWebhookEvent> // default: what a public site shows changing (below)
  collections?: Array<string> // default: all
  secret?: string | (() => string | undefined) // HMAC-SHA256 signing secret
  headers?: Record<string, string>
}
```

The names match the durable [events](../architecture/events-and-hooks): `document.created` or `document.updated` fires on every commit, `document.published` when a document goes live, `document.unpublished` when a live document is taken down, and `document.deleted` on deletion. Without `events`, a hook gets `document.published`, `document.unpublished`, `document.deleted`, and `document.updated` only while the document stays live. The short names (`publish`, `unpublish`, `delete`, `change` for created or updated, `update` for an update that stays live) are deprecated aliases: a list that uses them still matches, and deliveries carry the `document.*` name. Deliveries are JSON `POST`s signed with `x-cms-signature`; they are durable (enqueued in the commit transaction on the transactional outbox and delivered by the dispatcher with retries + dead-lettering). See [Webhooks](./routes-and-endpoints#webhooks) for the payload and verification, and [`/server`](./cms-core-server#webhooks) for delivery semantics.

### `CmsAdminConfig`

| Option | Default | Description |
| --- | --- | --- |
| `basePath?` | `''` | Admin URL prefix (e.g. `/admin`). Set it in the definition: `createRoutes(definition)` mounts the admin routes under it. |
| `locale?` | `'en'` | BCP 47 locale for admin dates and numbers. |
| `messages?` | — | Admin string overrides keyed by message id (see `defaultAdminMessages` in `@tanstack/cms-ui-react`). `{name}` placeholders are interpolated. |

### `CmsI18nConfig`

```ts
interface CmsLocale {
  code: string // BCP 47 tag stored on documents: 'en', 'pt-BR', …
  label?: string // shown in the admin; defaults to code
}

interface CmsI18nConfig {
  locales: ReadonlyArray<CmsLocale>
  defaultLocale?: string // default: the first locale
}
```

```ts
defineCms({
  // …
  i18n: {
    locales: [
      { code: 'en', label: 'English' },
      { code: 'es', label: 'Español' },
    ],
  },
})
```

With `i18n` set:

- A document's `locale` must be one of the configured codes; anything else is `VALIDATION_FAILED`. Documents saved without a `locale` get `defaultLocale`.
- The admin editor shows a locale picker built from `locales`, a link to the canonical document when the document is a translation (`translationOf`), and **Add translation**, which opens a new `<canonical-id>-<code>` document with `locale` and `translationOf` prefilled.
- The content list gets a locale filter (`?locale=es`), backed by `listDocumentSummaries({ locale })`.

Without `i18n`, the admin hides the locale controls and `locale` is free-form, as before. `contentLocales()` returns `{ locales, defaultLocale }`, or `undefined` when `i18n` is unset. `defineCms` throws if `defaultLocale` is not one of `locales`.

### Plugins

```ts
function definePluginDefinition(definition: CmsPluginDefinition): CmsPluginDefinition // also in /definition
function definePlugin(plugin: {
  definition: CmsPluginDefinition
  runtime?: CmsPluginRuntime
}): CmsPlugin

interface CmsPluginDefinition {
  name: string // unique within the app
  collections?: ReadonlyArray<Collection>
  adminNav?: Array<{ label: string; to: string; permission?: Permission }>
  routes?: Array<VirtualRouteNode> // mounted by createRoutes(definition), not defineCms
  adminRoutes?: Array<VirtualRouteNode> // same, mounted under admin.basePath
}

interface CmsPluginRuntime {
  blockTypes?: Array<BlockType>
  fieldTypes?: Array<FieldTypeDefinition> // defineFieldType(); admin input and cell come from the renderers module
  ops?: Array<CmsOpDefinition> // defineOp(); served over HTTP, Start, OpenAPI, and as agent tools
  eventHandlers?: Array<EventHandlerDefinition>
  onEvent?: (event: CmsEvent) => void // server-side, after every content change
}
```

A plugin packages a feature so an app adds it with one line. Like the app config, it has two halves: the **definition** (name, collections, admin nav, routes) is pure data that `cms.definition.ts` and `vite.config.ts` can load, and the **runtime** (ops, event handlers, block and field types) is server-bound. `definePlugin` throws if a key is on the wrong side, or if it gets the old flat `definePlugin({ name, … })` form; `pnpm codemod definition-split <path-to-your-app>`, run from a TanStack CMS checkout, rewrites that form.

`defineCms` merges each plugin's collections, block types, field types, and ops into the config, so they behave exactly like the app's own; a name that's already taken (by the app or another plugin) throws. The returned config's type includes plugin collections, so `Register` picks them up.

In a two-file app, list `analytics.definition` (or the plugin itself) in `defineCmsDefinition({ plugins })` and the plugin in the runtime config's `plugins`; the runtime entry replaces the definition's entry of the same name. A plugin with only a runtime half — no collections, routes, or admin routes, like the AT Protocol connector — can sit in the runtime config alone. A one-file app lists the plugin once in `defineCms({ plugins })`.

```ts validate=type
import { z } from 'zod'
import { defineCms, defineOp, definePlugin, definePluginDefinition } from '@tanstack/cms-core'

export const analytics = definePlugin({
  definition: definePluginDefinition({
    name: 'analytics',
    collections: [
      {
        name: 'pageview',
        label: 'Page views',
        titleField: 'path',
        fields: [{ name: 'path', label: 'Path', type: 'text', required: true }],
      },
    ],
    adminNav: [{ label: 'Analytics', to: '/analytics' }],
  }),
  runtime: {
    ops: [
      defineOp({
        name: 'topPages',
        access: 'content.read',
        description: 'The most viewed paths.',
        input: z.object({ limit: z.number().int().max(50).default(10) }),
        run: async () => [],
      }),
    ],
    onEvent: (e) => {
      if (e.event === 'document.published') console.log(`published ${e.collection}/${e.id}`)
    },
  },
})

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  plugins: [analytics],
})
```

- **Admin nav** links appear after the built-in ones, for sessions with `permission` (default `content.read`). `to` is relative to the admin base path.
- **Routes** are compiled into the router: `createRoutes(definition)` in `vite.config.ts` mounts the routes of every plugin in `defineCmsDefinition({ plugins })` (see [Routes](./routes-and-endpoints#createroutesdefinition-spec)), so a plugin with routes must be in the definition. `routes` keep their paths as written. Put admin pages in `adminRoutes` instead: they are mounted under the definition's `admin.basePath`, matching `adminNav`, so `adminRoutes: [route('/analytics', …)]` serves `/admin/analytics` when the base path is `/admin`. A route file shipped inside the plugin's package is copied with the prefixed path, like the built-in admin routes. An admin page route should render inside `AdminShell`.
- **`onEvent`** receives the same events as [`onCmsEvent`](./cms-core-server#oncmseventlistener), on the server only.

`cms.config.ts` also runs in the browser, so keep server-only code (SDK clients, secrets) inside op `run` functions behind lazy `import()`s, as with your own ops.

### `SeedStore`

```ts
interface SeedStore {
  documents: Record<string, Record<string, Doc>> // collection → id → document
}
```

### `Register` and registered types

```ts
interface Register {} // augment with { cms: typeof definition } or { cms: typeof cms }

type RegisteredCollections // your collections keyed by name, or Record<string, Collection>
type RegisteredCollectionName // their names (string when nothing is registered)
type RegisteredDoc<C extends string> // InferDoc of collection C, or Doc
type RegisteredAdminBasePath // admin.basePath literal, or ''
```

Augment `Register` once to type `RegisteredDoc`, `adminPath()`, and the `@tanstack/cms-client` collection helpers. `cms` may be the definition (collections, plugin collections, and `admin.basePath` are typed from it), the `defineCms` result, or the config passed to it. Register the `defineCms` result instead when you need app ops typed (`RegisteredOps`), since ops live in the runtime config:

```ts
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
```

---

## Theme

### `getTheme()`

```ts
function getTheme(): ResolvedTheme

interface ResolvedTheme {
  name: string
  tagline: string
  variant: CmsVariant
  footer: string
  tokens: Record<string, string>
  fontLinks: Array<string>
}
```

The registered theme with defaults applied and `tokens` merged over `DEFAULT_TOKENS`.

### `themeCss(theme?)`

```ts
function themeCss(theme?: ResolvedTheme | CmsTheme): string
```

The tokens as a `:root{--cms-<key>:<value>;…}` rule for a `<style>` tag. Pass a theme to merge its tokens over the registered ones.

### `DEFAULT_TOKENS`

```ts
const DEFAULT_TOKENS: Record<string, string>
```

Default value of every built-in token. The full table is in [Theming](../schema/theming-and-variants#design-tokens).

---

## SEO

### `cmsHead(doc, options?)`

```ts
function cmsHead<TDoc extends object = Doc>(
  doc: TDoc | null | undefined,
  options?: CmsHeadOptions,
): CmsHeadResult

interface CmsHeadOptions {
  collection?: string | Collection // its roles: titleField, summaryField, imageField, bylineField, dateField
  siteName?: string // default getTheme().name
  title?: string
  description?: string
  image?: string
  canonicalUrl?: string // <link rel="canonical"> and og:url
  type?: 'website' | 'article' // default 'article' for 'post', else 'website'
  noIndexDrafts?: boolean // default true: unpublished docs get noindex, nofollow
  jsonLd?: boolean | Record<string, unknown> // true derives one with cmsJsonLd
}

interface CmsHeadResult {
  meta: Array<Record<string, string>>
  links: Array<Record<string, string>>
  scripts: Array<{ type: string; children: string }>
}
```

Builds `<title>`, description, OpenGraph, Twitter, canonical, robots, and JSON-LD tags for a route's `head()`. The document's `seo` group overrides the title, description, image, and canonical URL; `seo.noindex` adds `noindex, nofollow`. Root-relative images are made absolute against `canonicalUrl`.

```ts validate=type
import { cmsHead } from '@tanstack/cms-core'

const { meta, links, scripts } = cmsHead(
  { title: 'Pricing', description: 'Plans for every team', published: true },
  { canonicalUrl: 'https://example.com/pricing', jsonLd: true },
)
```

### `cmsJsonLd(doc, options?)`

```ts
function cmsJsonLd<TDoc extends object = Doc>(
  doc: TDoc | null | undefined,
  options?: CmsJsonLdOptions,
): Record<string, unknown>

interface CmsJsonLdOptions {
  collection?: string | Collection
  url?: string // absolute page URL
  siteName?: string // adds a publisher for article types
  type?: string // default: the collection's `schemaType`, else 'WebPage'
}
```

schema.org data for a document: `headline` (article types) or `name`, `description` (the `summaryField`), `image`, `url`, `datePublished` (the `dateField`), `dateModified` (`_updatedAt`), and `author` (the `bylineField`).

### `seoField()`

```ts
function seoField(): Field
```

A `group` field named `seo`: `title` (max 70), `description` (max 160), `image`, `canonical` (`url`), and `noindex` (`boolean`).

### `seoOverrides(doc)`

```ts
function seoOverrides(doc: object | null | undefined): SeoOverrides

interface SeoOverrides {
  title?: string
  description?: string
  image?: string
  canonical?: string
  noindex?: boolean
}
```

The trimmed, non-empty values of a document's `seo` group (`{}` when it has none).

### `redirectsCollection(name?)`

```ts
function redirectsCollection(name?: string): Collection // default 'redirect'
```

A collection with `from` (path starting with `/`, unique, indexed), `to` (path or URL), and `permanent` (default `true` → 301; `false` → 302).

---

## Schema and fields

The full guide is [Collections & Fields](../schema/collections-and-fields).

### `defineCollection(collection)` and `defineBlock(block)`

```ts
function defineCollection<const TCollection extends Collection>(collection: TCollection): TCollection
function defineBlock<const TBlock extends BlockType>(block: TBlock): TBlock
```

Identity helpers that keep literal types for `InferDoc` / `InferBlock`. `defineBlock` throws when the block type has a `component`: block renderers live in the app's renderers module (see [Custom block renderers](../schema/blocks-and-rendering#custom-block-renderers)).

### `collections()`, `blockTypes()`, `blockTypeMap()`

```ts
function collections(): Record<string, Collection>
function blockTypes(): Array<BlockType>
function blockTypeMap(): Record<string, BlockType>
```

Read the registered collections (keyed by `name`) and block palette.

### `schemaFor(collection)` and `scalarSchemaFor(collection)`

```ts
function schemaFor(collection: Collection): z.ZodObject<…>
function scalarSchemaFor(collection: Collection): z.ZodObject<…>
```

`schemaFor` is the Zod schema for a full document (fields plus system metadata) and is what the store validates with. `scalarSchemaFor` leaves out `blocks` fields, for AI structured output.

```ts validate=type
import { defineCollection, emptyDoc, schemaFor } from '@tanstack/cms-core'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'tags', label: 'Tags', type: 'multiselect', options: ['news', 'guides'] },
  ],
})

const result = schemaFor(post).safeParse({ ...emptyDoc(post), title: 'Hello', tags: ['news'] })
if (!result.success) console.log(result.error.issues)
```

### `schemaIssues(collection, doc)`

```ts
function schemaIssues(collection: Collection, doc: Record<string, unknown>): Array<SchemaIssue>
interface SchemaIssue { path: Array<string>; message: string }
```

What a write would report from the schema, without saving. It fills derived fields as a write does, parses with `schemaFor`, and adds `required` on the fields that `showWhen` shows. The write path runs the same functions, so the issues match a save's `VALIDATION_FAILED` details. Custom `validate`, relation targets, `unique`, hooks and access aren't included: only the server runs them. Client-safe; `DocForm` uses it to validate before a save.

```ts validate=type
import { defineCollection, emptyDoc, schemaIssues } from '@tanstack/cms-core'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
})

schemaIssues(post, { ...emptyDoc(post), title: '' })
// → [{ path: ['title'], message: 'Title is required' }]
```

### `blocksSchema()`, `aiBlocksSchema()`, `normalizeBlocks(raw)`

```ts
function blocksSchema(): z.ZodArray<…>
function aiBlocksSchema(): z.ZodArray<…>
function normalizeBlocks(raw: Array<Record<string, unknown>>): Array<Block>
```

`blocksSchema` is the strict discriminated-union schema for a `blocks` array. `aiBlocksSchema` is a union-free variant for LLM structured output, and `normalizeBlocks` turns its output back into typed blocks. See [Blocks & Rendering](../schema/blocks-and-rendering#validating-blocks-blocksschema-and-aiblocksschema).

### Defaults and derived values

```ts
function emptyDoc(collection: Collection): Doc
function emptyBlock(type: string): Block
function emptyArrayItem(field: Field): Doc
function fillDerivedFields<T extends Record<string, unknown>>(collection: Collection, doc: T): T & Record<string, unknown>
function slugify(input: string): string
```

`emptyDoc`, `emptyBlock`, and `emptyArrayItem` return new values with every field at its default. `fillDerivedFields` fills empty `slug` fields from their `from` field (default: `titleField`). `slugify` makes lowercase kebab-case, at most 96 characters.

### Field lookups

```ts
function getBlocksField(collection: Collection): string | undefined // blocksField, else first `blocks` field
function getImageField(collection: Collection): string | undefined // imageField, else first `image` field
function getSlugField(collection: Collection): string | undefined // slugField, else a field named `slug`
function getSummaryField(collection: Collection): string | undefined // summaryField
function getBylineField(collection: Collection): string | undefined // bylineField
function getBodyField(collection: Collection): string | undefined // bodyField, else first `markdown` or `richtext` field that isn't the summary
function getDateField(collection: Collection): string | undefined // dateField
function getCollectionRoles(collection: Collection): CollectionRoles // { title, slug, blocks, image, summary, byline, body, date }
function normalizeFieldOptions(options?: ReadonlyArray<FieldOption>): Array<NormalizedFieldOption>
function isFieldVisible(field: Field, siblings: Record<string, JsonValue | undefined> | undefined): boolean // field.showWhen vs siblings
```

### Schema types

| Type | Description |
| --- | --- |
| `FieldType` | The 20 field type names (`'text'`, `'textarea'`, `'markdown'`, `'richtext'`, `'number'`, `'boolean'`, `'image'`, `'blocks'`, `'select'`, `'multiselect'`, `'relation'`, `'date'`, `'datetime'`, `'json'`, `'slug'`, `'email'`, `'url'`, `'color'`, `'group'`, `'array'`). |
| `Field` | A field descriptor. See [Field properties](../schema/collections-and-fields#field-properties). |
| `FieldTypeDefinition` | `{ name, schema, defaultValue?, hint? }` from `defineFieldType`. Data only: its admin input and list cell come from `defineRenderers({ fieldTypes })` in `@tanstack/cms-ui-react`, and one with `input` or `cell` throws. |
| `FieldInputProps`, `FieldCellProps` | What a custom admin input (`{ field, value, onChange, changed, disabled? }`) and list cell (`{ field, value }`) receive. |
| `FieldOption` / `NormalizedFieldOption` | `string \| { value, label }` / `{ value, label }`. |
| `FieldCondition` | `{ field, equals?, oneOf? }` — a field's `showWhen` visibility rule. See [Conditional fields](../schema/collections-and-fields#conditional-fields). |
| `FieldValidator` | `StandardSchemaV1Like \| FieldValidatorFn`. |
| `FieldValidatorFn` | `(value, { doc, id, collection }) => string \| true \| null \| undefined \| void` (or a Promise of it). A non-empty string is an error. |
| `StandardSchemaV1Like` | The subset of the Standard Schema v1 interface the engine calls (`'~standard'.validate`). |
| `Collection` | A collection definition (`name`, `label`, `titleField`, `fields`, `path?`, `publicPrefix?`, `locatorStrategy?`, `isSingleton?`, `readOnly?`, `storage?`, `migrations?`, `access?`, `hooks?`, `admin?`, and field-role overrides). See [Collection options](../schema/collections-and-fields#collection-options). |
| `CollectionAdmin` | `{ columns?: Array<string>; defaultSort?: { field: string; dir?: 'asc' \| 'desc' } }`. |
| `CollectionHooks` | Pre-commit lifecycle hooks: `preValidate`, `postValidate`, `preDelete`, plus the `postRead` response transform. `afterChange` / `afterDelete` are deprecated in favour of `defineEventHandler`. See [Events & Hooks](../architecture/events-and-hooks). |
| `ChangeHookArgs` | `{ doc, id, operation, actor }` — what a pre-commit mutating hook receives. |
| `BlockType` | `{ type, label, fields }`. Data only: renderers are bound with `defineRenderers` from `@tanstack/cms-ui-react`, and a block type with a `component` throws. |
| `Block` | `{ _type: string } & { [key: string]: JsonValue }`. |
| `Doc` | `{ [key: string]: JsonValue }`. |
| `JsonValue` | Any JSON value. |
| `SystemMetadata` | `published`, `slug`, `publishAt`, `unpublishAt`, `locale`, `translationOf`, `translations`, `_revision`, `_updatedAt`. |
| `InferFieldValue<F>` | The value type of one field. |
| `InferDoc<C>` | Document type of a collection (fields plus `SystemMetadata`). |
| `InferBlock<B>` | Block type, with `_type` as a literal. |

---

## Operation registry

### `opSchemas` and `OpSchema`

```ts
interface OpSchema {
  name: string
  description: string
  inputSchema: z.ZodTypeAny
  kind: 'read' | 'write' // write ops stage changes in the review queue
}

const opSchemas: Array<OpSchema>
```

The agent tool set, shared by the content agent, the HTTP MCP server, and WebMCP: `list_collections`, `list_documents`, `get_document`, `read_document` (deprecated), `search_documents`, `list_revisions`, `list_translations` (read), and `save_document`, `create_document` (deprecated), `update_document` (deprecated), `delete_document`, `unpublish_document`, `restore_revision`, `schedule_document` (write, always staged for review). The server runs them with `runOp()` from `@tanstack/cms-core/server`. See [Shared Operation Registry](../mcp/operations-registry).

These agent tools are separate from the HTTP API operations (`saveDoc`, `get`, `list`, …) in [`@tanstack/cms-api`](./cms-api).

### `related(result, path)`

```ts
function related<C extends string, P extends RelationPath<C>>(
  result: { collection: C; relations?: Relations },
  path: P,
): RelatedAt<C, P>
```

The related document(s) at `path` of a populated `get`/`list` result (see [`getAs` and `listAs`](./cms-core-server#getasctx-options-and-listasctx-options)). Paths are relation field paths as `relations` keys them (`author`, `seo.image`, `blocks.2.author`). For a top-level relation field of a registered collection, the result is typed as the target's document (an array for `many: true`). It is `null` when the path wasn't populated, or the target is missing or hidden. `@tanstack/cms-client` exports the same function.

---

## Events

### `defineEventHandler(definition)`

Registers a durable async event handler, installed via `defineCms({ eventHandlers })`. Handlers run after commit, off the write path, with at-least-once delivery and retries. See [Events & Hooks](../architecture/events-and-hooks) for the full model; the runtime (`runEventDispatch`) lives in [`@tanstack/cms-core/server`](./cms-core-server#events).

```ts
function defineEventHandler(definition: EventHandlerDefinition): EventHandlerDefinition
```

| Type | Notes |
| --- | --- |
| `EventHandlerDefinition` | `{ on, collection?, where?, run?, schedule?, maxAttempts?, disableAfter?, maxDepth?, access?, ai?, budget?, onLowConfidence? }`. |
| `EventHandlerContext` | `{ event, cms }` passed to `run`. |
| `CmsEventEnvelope` | The immutable event: `{ id, type, collection?, documentId?, actor, occurredAt, payload, previous?, changedFields?, causationId? }`. |
| `CmsEventType` / `CmsEventTypeInput` | The event catalog (`document.*`, `revision.*`, `review.*`, `media.*`, `import.*`, `cron`, `handler.*`), plus a free-form string. |
| `ScopedCmsClient` | The capability-scoped write client handed to `run` (`readDocument`, `listDocuments`, `createDocument`, `updateDocument`, `deleteDocument`, `unpublishDocument`). |
| `CmsEventsConfig` | `defineCms({ events })`: `{ dispatch?, batchSize?, maxAttempts?, disableAfter?, baseRetryMs?, maxRetryMs? }`. |

---

## Authentication contract

### `CmsAuthConfig`

```ts
interface CmsAuthConfig {
  getUser: (ctx: { request: Request }) =>
    | CmsSessionInput
    | CmsUser
    | null
    | Promise<CmsSessionInput | CmsUser | null>
  defaultRole?: string // role for signed-in users whose role isn't a CMS role; default: none
  HeaderControl?: ComponentType<{ session: CmsSession }> // rendered in the site and admin headers
}
```

`getUser` resolves the current user from the request with any auth library. Return `null` for anonymous visitors. A user's `role` must be a built-in or custom CMS role (or `isAdmin: true`); otherwise `defaultRole` applies, and without it the user has no CMS access. See [Authentication & Authorization](../architecture/authentication).

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import type { CmsUser } from '@tanstack/cms-core'

async function lookupUser(request: Request): Promise<CmsUser | null> {
  const id = request.headers.get('x-user-id')
  return id ? { id, name: 'Jane', role: 'editor' } : null
}

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  auth: {
    getUser: ({ request }) => lookupUser(request),
    defaultRole: 'viewer',
  },
})
```

### Session types

```ts
interface CmsUser {
  id: string
  name?: string
  email?: string
  role?: string
  isAdmin?: boolean
}

interface CmsSession {
  isAuthenticated: boolean
  isAdmin: boolean // role === 'admin'
  user: CmsUser | null
  role: string | null // null = no CMS access
  permissions: Array<Permission>
  scope?: CmsSessionScope
  ai?: CmsAiCapabilities
}

interface CmsSessionScope {
  collections?: Array<string> // API key collection scope
  apiKeyId?: string
}

interface CmsAiCapabilities {
  text: boolean
  image: boolean
}

type CmsSessionInput = Omit<CmsSession, 'role' | 'permissions'> &
  Partial<Pick<CmsSession, 'role' | 'permissions'>>

interface ComponentType<P> {
  (props: P): unknown // framework-neutral component type
}
```

### `normalizeSession(input)`

```ts
function normalizeSession(input: CmsSessionInput | CmsSession | CmsUser | null | undefined): CmsSession
```

Turns what `getUser` returned into a `CmsSession`: derives the role (`isAdmin: true` implies `admin`), applies `defaultRole`, and resolves permissions.

### `DEFAULT_UNCONFIGURED_SESSION` and `UNAUTHENTICATED_SESSION`

```ts
const DEFAULT_UNCONFIGURED_SESSION: CmsSession // local admin, used without `auth` in development
const UNAUTHENTICATED_SESSION: CmsSession // anonymous, no permissions
```

---

## Roles and permissions

These are client-safe so UIs can hide what a user can't do; the server enforces the same rules.

### `PERMISSIONS` and `Permission`

```ts
const PERMISSIONS: readonly [
  'content.read', // admin reads, including drafts
  'content.write', // create and edit (staged without content.publish)
  'content.publish', // publish, unpublish, schedule, restore
  'content.delete',
  'review.decide', // approve or reject staged changes
  'media.upload',
  'media.delete',
  'agent.use', // content agent, on-page AI, image AI, MCP
  'settings.manage', // API keys and settings
]
type Permission = (typeof PERMISSIONS)[number]
```

### `ROLE_PERMISSIONS` and `BuiltInRole`

```ts
type BuiltInRole = 'viewer' | 'author' | 'editor' | 'admin'
const ROLE_PERMISSIONS: Record<BuiltInRole, ReadonlyArray<Permission>>
```

| Role | Permissions |
| --- | --- |
| `viewer` | `content.read` |
| `author` | `content.read`, `content.write`, `media.upload`, `agent.use` (saves go to review) |
| `editor` | author + `content.publish`, `content.delete`, `review.decide`, `media.delete` |
| `admin` | every permission |

### `permissionsForRole(role, customRoles?)`

```ts
function permissionsForRole(
  role: string | null | undefined,
  customRoles?: Record<string, ReadonlyArray<Permission>>,
): Array<Permission>
```

Permissions of a role, with `defineCms({ roles })` overrides taking precedence.

### `hasPermission(session, permission)`

```ts
function hasPermission(session: Pick<CmsSession, 'permissions'> | null | undefined, permission: Permission): boolean
```

### `canAccessCollection(session, collection, action, doc?)`

```ts
function canAccessCollection(
  session: CmsSession,
  collection: { name: string; access?: CollectionAccess } | undefined,
  action: CollectionAction,
  doc?: Record<string, unknown> | null,
): boolean
```

Checks the global permission for `action`, then the API key's collection scope, then the collection's `access` rule.

```ts validate=type
import { UNAUTHENTICATED_SESSION, canAccessCollection, hasPermission, normalizeSession } from '@tanstack/cms-core'

const session = normalizeSession({ id: 'u1', role: 'author' })
hasPermission(session, 'content.publish') // false
canAccessCollection(session, { name: 'post' }, 'update') // true
canAccessCollection(UNAUTHENTICATED_SESSION, { name: 'post' }, 'read') // false
```

### `checkRule(rule, session, doc?)`

```ts
function checkRule(rule: AccessRule | undefined, session: CmsSession, doc?: Record<string, unknown> | null): boolean | undefined
```

Evaluates one access rule; `undefined` when there is no rule.

### Access types

```ts
type CollectionAction = 'read' | 'write' | 'create' | 'update' | 'publish' | 'delete'
type AccessRule = ReadonlyArray<string> | ((ctx: AccessRuleContext) => boolean)
interface AccessRuleContext {
  session: CmsSession
  doc?: Record<string, unknown> | null
}
type CollectionAccess = Partial<Record<CollectionAction, AccessRule>>
interface FieldAccess {
  read?: AccessRule
  write?: AccessRule
}
```

---

## Errors

### `CmsError`

```ts
class CmsError extends Error {
  readonly code: CmsErrorCode
  readonly status: number
  readonly details?: unknown
  constructor(message: string, code?: CmsErrorCode, details?: unknown) // code default 'BAD_REQUEST'
  toJSON(): CmsErrorJson
}

interface CmsErrorJson {
  error: { code: CmsErrorCode; message: string; details?: unknown }
}
```

Every error the engine throws on purpose. Transports map it to the HTTP status and the `{ error: { code, message, details? } }` body. Throw it from hooks or your own server code to get the same treatment.

### `CMS_ERROR_CODES`, `CmsErrorCode`, `statusForCode(code)`, `isCmsError(e)`

```ts
const CMS_ERROR_CODES: ReadonlyArray<CmsErrorCode>
function statusForCode(code: CmsErrorCode): number
function isCmsError(e: unknown): e is CmsError // also matches CmsErrors from another copy of the package
```

| Code | Status | Code | Status |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | `CONFLICT` | 409 |
| `UNAUTHORIZED` | 401 | `PAYLOAD_TOO_LARGE` | 413 |
| `FORBIDDEN` | 403 | `UNSUPPORTED_MEDIA_TYPE` | 415 |
| `NOT_FOUND` | 404 | `VALIDATION_FAILED` | 422 |
| `METHOD_NOT_ALLOWED` | 405 | `RATE_LIMITED` | 429 |
| `INTERNAL` | 500 | `NOT_CONFIGURED` | 501 |

```ts validate=type
import { CmsError, isCmsError, statusForCode } from '@tanstack/cms-core'

try {
  throw new CmsError('Title is taken', 'CONFLICT', { field: 'title' })
} catch (e) {
  if (isCmsError(e)) console.log(e.status === statusForCode('CONFLICT'), e.toJSON())
}
```

---

## `@tanstack/cms-core/storage`

The storage contract plus the built-in SQLite, Cloudflare D1, and read-only Markdown adapters. Safe to import in `cms.config.ts`: Node built-ins load lazily on first use, on the server only.

### `createSqliteStorage(options?)`

```ts
function createSqliteStorage(options?: SqliteStorageOptions): StorageAdapter

interface SqliteStorageOptions {
  path?: string | (() => string) // default `<dataDir>/cms.db`; ':memory:' for tests
}
```

The default storage, on Node's built-in `node:sqlite` (Node 22.13 or later). Migrations run automatically on open; documents get indexed columns and a trigram FTS5 search index.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createSqliteStorage } from '@tanstack/cms-core/storage'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  storage: createSqliteStorage({ path: () => `${process.env.CMS_DATA_DIR ?? '.data'}/content.db` }),
})
```

### Cloudflare D1: `createD1Storage` & `createD1Driver`

```ts
function createD1Storage(options: D1StorageOptions | D1DatabaseLike): StorageAdapter
function createD1Driver(options: D1StorageOptions | D1DatabaseLike): SqlDriver

type D1BindingSource =
  | D1DatabaseLike
  | (() => D1DatabaseLike | Promise<D1DatabaseLike>)

interface D1StorageOptions {
  binding: D1BindingSource
}

interface D1DatabaseLike {
  prepare: (query: string) => D1PreparedStatementLike
  exec: (query: string) => Promise<unknown>
  batch?: (statements: Array<D1PreparedStatementLike>) => Promise<Array<unknown>>
}
```

Wraps any Cloudflare Workers D1 binding (`env.DB`) in the standard `SqlDriver` / `createSqlStorage` contract without requiring `@cloudflare/workers-types` at compile time. Pass a lazy `{ binding: () => env.DB }` so `cms.config.ts` stays isomorphic.

D1 and its binding exports are experimental and outside the 1.0 stability guarantee. The adapter declares `transactionMode: 'batch'`, requires `batch()`, and cannot promise callback-wide rollback or cross-Worker isolation. Node SQLite and libSQL use the stable atomic transaction contract.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createD1Storage } from '@tanstack/cms-core/storage'
import type { D1DatabaseLike } from '@tanstack/cms-core/storage'

declare const getD1Binding: () => D1DatabaseLike

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  storage: createD1Storage({ binding: () => getD1Binding() }),
})
```

### Read-only Markdown files: `createMarkdownStorage`

```ts
function createMarkdownStorage(options?: MarkdownStorageOptions): StorageAdapter

interface MarkdownStorageOptions {
  dir?: string | (() => string) // default `<cwd>/content`
  collections?: Record<string, string | (() => string)> // explicit collection → directory map
  bodyField?: string // default 'body'
  recursive?: boolean // default false
  defaultPublished?: boolean // default true
}
```

A read-only `StorageAdapter` (`readOnly: true`) backed by `.md` files with YAML frontmatter on disk. Attach it to a single collection (`defineCollection({ storage: createMarkdownStorage({ dir }) })`) to mix git-backed Markdown with database-backed collections, or pass it to `defineCms({ storage })`. Collections backed by `createMarkdownStorage()` automatically behave as `readOnly: true` (create, update, stage, and delete are rejected with `FORBIDDEN`, and the admin hides editing controls). Also exports `parseFrontmatter`, `parseMarkdownFile`, `evaluateStorageQuery`, and `MarkdownDoc`.

```ts validate=type
import { defineCms, defineCollection } from '@tanstack/cms-core'
import { createMarkdownStorage } from '@tanstack/cms-core/storage'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      bodyField: 'body',
      storage: createMarkdownStorage({ dir: 'content/posts' }),
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'body', label: 'Body', type: 'markdown' },
      ],
    }),
  ],
  blockTypes: [],
})
```

### SQL adapter kit

For SQLite-family backends: implement a `SqlDriver` and wrap it with `createSqlStorage()` to get a complete `StorageAdapter` (this is how `createD1Storage()` and `@tanstack/cms-store-libsql` work).

```ts
function createSqlStorage(driver: SqlDriver): StorageAdapter
function createNodeSqliteDriver(path: string | (() => string)): SqlDriver
function createMutex(): <T>(fn: () => Promise<T>) => Promise<T> // FIFO async lock

type SqlValue = string | number | bigint | null | Uint8Array

interface SqlExecutor {
  all: <T = Record<string, unknown>>(sql: string, params?: Array<SqlValue>) => Promise<Array<T>>
  get: <T = Record<string, unknown>>(sql: string, params?: Array<SqlValue>) => Promise<T | undefined>
  run: (sql: string, params?: Array<SqlValue>) => Promise<void>
  exec: (sql: string) => Promise<void> // one or more statements, no parameters
}

interface SqlDriver extends SqlExecutor {
  readonly name: string
  readonly transactionMode?: 'atomic' | 'batch' // default atomic; D1 is experimental batch
  transaction: <T>(fn: (tx: SqlExecutor) => Promise<T>) => Promise<T> // must serialize transactions
  close: () => Promise<void>
}
```

### Migrations

```ts
const SQL_MIGRATIONS: Array<SqlMigration>
const LATEST_SCHEMA_VERSION: number
function runSqlMigrations(driver: SqlDriver, migrations?: Array<SqlMigration>): Promise<Array<number>> // versions applied
function currentSchemaVersion(db: SqlExecutor): Promise<number>

interface SqlMigration {
  version: number
  name: string
  up: (db: SqlExecutor) => Promise<void>
}
```

Versioned schema migrations for the SQL adapters. `createSqlStorage` runs them on `init()`; `tanstack-cms migrate` runs them explicitly.

### `StorageAdapter`

```ts
interface StorageAdapter extends StorageOps {
  readonly name: string
  readonly readOnly?: boolean // true for read-only adapters such as createMarkdownStorage()
  init: () => Promise<void> // create/upgrade the schema; idempotent
  transaction: <T>(fn: (tx: StorageOps) => Promise<T>) => Promise<T> // atomic; concurrent writes to one record serialize
  close: () => Promise<void>
  ensureIndexes?: (fields: ReadonlyArray<string>) => Promise<void> // `index` / `unique` fields
  ensureUniqueIndexes?: (
    fields: ReadonlyArray<{ collection: string; field: string }>,
  ) => Promise<void> // database-enforced `unique`; violations throw VALIDATION_FAILED
  schemaStatus?: () => Promise<{ current: number; latest: number }>
  migrate?: () => Promise<Array<number>>
  backup?: (path: string) => Promise<void> // consistent snapshot; else backups use a JSON export
}
```

`StorageOps` covers documents (`getDocument`, `getDocuments`, `findDocumentsBySlug`, `queryDocuments`, `findDueScheduled`, `findDueUnpublish`, `putDocument`, `deleteDocument`), the review queue (`getPending`, `getPendingFor`, `listPending`, `listPendingCreates`, `putPending`, `deletePending`, `deletePendingFor`), revisions (`listRevisions`, `maxRevision`, `insertRevision`), audit (`listAudit`, `insertAudit`), media metadata (`getMedia`, `listMedia`, `putMedia`, `deleteMedia`, `findDocumentsContaining`), API keys (`getApiKeyByHash`, `listApiKeys`, `putApiKey`), and key/value metadata (`getMeta`, `setMeta`). It also includes an optional `OutboxOps` surface (`insertEvent`, `claimEvents`, `markEventDone`, `markEventFailed`, `deadLetterEvent`, schedule methods) that backs the async event system; SQLite-family adapters implement it automatically, and adapters that omit it simply fall back to in-process-only delivery. Adapters only persist records; validation, hooks, the review gate, and access control stay in the engine.

`StorageOps` also supports optional `count(collection, filter)` and
`groupBy(collection, field, filter)` aggregation methods. Built-in SQL and
Markdown adapters implement them, and composite storage routes them to the
collection's adapter. `StorageFilter` carries `publishedOnly`, `locale`, `search`,
and `where`; `StorageGroup` is `{ value: unknown, count: number }`. Bucket order
is unspecified. Null and missing values share a bucket; arrays are grouped as
whole values.

Locators: the engine passes each document's locators to `putDocument` as
`DocumentIndex.locators` (`Array<{ locale, locator }>`, empty for a trashed
document). An adapter that stores them replaces the document's set on each
put, drops it with `deleteDocument`, rejects a `{ collection, locale, locator }`
another document holds with `VALIDATION_FAILED`, and implements the optional
`findDocumentsByLocator(collection, locator, locale?)`, returning
`Array<{ id, locale }>`. When `locators` is absent the stored set is left
alone. The engine fills an adapter's index from its stored documents on first
use (and after config changes to how locators are derived), with
`putDocument`. The SQL adapters and Postgres implement it; an adapter without
it, such as `createMarkdownStorage()`, falls back to slug and id lookups, or a
scan of the collection for the root, a custom `locatorStrategy`, or a
`localized` slug.

### Record and query types

| Type | Description |
| --- | --- |
| `DocumentRecord` | `{ collection, id, doc, updatedAt }`. |
| `DocumentIndex` | Columns the engine denormalizes on every write: `published`, `locale`, `slug`, `title`, `publishAt`, `unpublishAt`. |
| `IndexedDocumentRecord` | `DocumentRecord & DocumentIndex`. |
| `PendingRecord` | A staged change: `{ id, collection, docId, type, before, after, actor, instruction?, createdAt, source, baseRevision? }`. |
| `PendingSource` | `'agent'` (an AI agent), `'draft'` (a draft of a published doc), or `'review'` (submitted by a user without publish rights). |
| `WriteType` | `'create' \| 'update' \| 'delete'`. |
| `RevisionRecord` | `{ id, collection, docId, revision, doc, actor, summary?, createdAt }`. |
| `AuditRecord` | `{ id, collection, docId, type, actor, decision: 'approved' \| 'rejected', at }`. |
| `MediaRecord` | `{ id, key, filename, ext, mime, sizeBytes, width?, height?, alt?, createdAt }`. |
| `ApiKeyRecord` | `{ id, name, prefix, hash, role, collections?, createdAt, lastUsedAt?, revokedAt? }` (`hash` is SHA-256 of the key). |
| `StorageQuery` | `{ collections, publishedOnly?, locale?, search?, where?: Array<WhereEq>, sort?, limit?, offset? }`. |
| `StorageQueryResult` | `{ items: Array<IndexedDocumentRecord>, total }`. |
| `WhereEq` | `{ field, value, scalar? }` — equality; array fields match when they contain `value`. |
| `Page` | `{ limit?, offset? }`. |

---

## `@tanstack/cms-core/media`

The media byte-store contract and the local-disk adapter. S3, R2, and MinIO are in [`@tanstack/cms-media-s3`](./adapters#tanstackcms-media-s3). Safe to import in `cms.config.ts`.

### `createLocalMedia(options?)`

```ts
function createLocalMedia(options?: LocalMediaOptions): MediaAdapter

interface LocalMediaOptions {
  dir?: string | (() => string) // default `<dataDir>/uploads`
}
```

The default media adapter: files on local disk.

### `MediaAdapter`

```ts
interface MediaAdapter {
  readonly name: string
  put: (key: string, bytes: Uint8Array, options: { contentType: string }) => Promise<void>
  get: (key: string) => Promise<MediaObject | null>
  delete: (key: string) => Promise<void>
  list?: () => AsyncIterable<MediaListEntry> // enumerate objects (backups, legacy import)
  publicUrl?: (key: string) => string | null // CDN URL; /api/media/<id> then redirects there
}

interface MediaObject {
  bytes: Uint8Array
  contentType?: string
}

interface MediaListEntry {
  key: string
  size: number
  lastModified?: Date
}
```

A media adapter only stores bytes by key. Metadata (filename, MIME type, dimensions, alt text) lives in the storage adapter, and documents always store the portable `/api/media/<id>` URL, so switching adapters never rewrites content.

### Helpers

```ts
function isSafeMediaKey(key: string): boolean // flat or `/`-nested safe segments, no `.` / `..`
function sniffImage(bytes: Uint8Array, hintMime?: string): SniffResult | null // magic-byte image detection
function imageDimensions(bytes: Uint8Array, ext: string): { width: number; height: number } | null
const MIME_BY_EXT: Record<string, string>

interface SniffResult {
  ext: string
  mime: string
}
```

```ts validate=type
import { MIME_BY_EXT, isSafeMediaKey, sniffImage } from '@tanstack/cms-core/media'

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
sniffImage(png) // { ext: 'png', mime: 'image/png' }
isSafeMediaKey('../etc/passwd') // false
MIME_BY_EXT.webp // 'image/webp'
```

## Persistent interface definitions

`defineInterfaceCollection(name = 'interfaces')` creates the protected content
shape for persisted pages and reports. Add it to `collections` and configure
`interfaces: { collection: name }` to opt in.

The client-safe entry exports `interfaceDefinitionSchema`, `interfaceNodeSchema`,
`interfaceStateSchema`, `interfaceInputSchema`, `interfaceScheduleSchema`, and
`interfaceComponentTypes`,
plus the `InterfaceDefinition`, `InterfaceNode`, `InterfaceState`, and
`InterfaceResult` types. Definitions are bounded JSON component trees with
saved server-side data-source and handler code. `InterfaceResult.subscriptions`
maps component IDs to the collections queried during execution.

`interfaceScheduleHandlers(collection, run)` supplies the minutely cron and
interface lifecycle handlers. Configure `interfaces.scheduleSession(userId)`
to resolve the owner's current session before each scheduled snapshot. Use
server-only callbacks in applications that bundle the config for browsers. See
[persistent pages and reports](../schema/building-pages#persistent-code-mode-pages-and-reports)
for a complete configuration and definition example.
