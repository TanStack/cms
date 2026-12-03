/**
 * The CMS config registry — the one seam an app uses to inject its content
 * model into the core engine.
 *
 * `defineCms({ collections, blockTypes, ... })` is called once by the consuming
 * app (see an example's `cms.config.ts`); every core module reads the result
 * lazily through `getCmsConfig()` rather than importing a hard-coded content
 * model. That is what lets the same engine, admin UI, and routes serve a blog,
 * a Payload migration target, etc. — each app differs only by its config.
 *
 * Client-safe: this module holds plain data and types, no server imports, so
 * both the browser bundle and the server read the same registry. The app's
 * entry imports its `cms.config.ts` (which calls `defineCms`) before anything
 * touches `getCmsConfig()`, so the config is always registered first.
 */
import { DEFAULT_ASSET_COLLECTION, buildAssetCollection } from './assets'
import {
  collectionsByName,
  isCmsDefinition,
  normalizeAdminBasePath,
  publicPrefixes,
} from './lib/definition'
import type {
  CmsDefinition,
  CmsDefinitionConfig,
  DEFINITION_KEYS,
} from './lib/definition'
import {
  PLUGIN_DEFINITION_KEYS,
  PLUGIN_RUNTIME_KEYS,
  assertNoBlockComponent,
  assertNoFieldComponents,
  assertNoFieldTypeComponents,
} from './lib/authoring'
import type {
  BlockType,
  Collection,
  CollectionHooks,
  Doc,
  FieldTypeDefinition,
  InferDoc,
  StandardSchemaV1,
} from './schema'
import type { CmsAuthConfig, CmsSession } from './lib/auth'
import type { StorageAdapter, StorageFactory } from './storage/types'
import type { MediaAdapter } from './media/types'
import type { MediaKind } from './media/sniff'
import type { CollectionAccess, Permission } from './lib/access'
import type {
  CmsOpDefinition,
  CmsOpContext,
  OpInputOf,
  OpOutputOf,
} from './ops'
import type { InterfaceRuntimeInput } from './interfaces'
import type { CmsEventsConfig, EventHandlerDefinition } from './events'
import type { AnyDocumentStateStrategy } from './document-state'
import type { PublishingStrategy } from './publishing'

/** The seed store an app ships so a fresh install isn't empty. */
export interface SeedStore {
  documents: Record<string, Record<string, Doc>>
}

/**
 * Public-site layout family. The admin UI (editor, agent, review) looks the
 * same everywhere; this only skins the public-facing routes (home, pages,
 * posts) so a migrated app can resemble its source CMS.
 *   - `default` — the generic TanStack CMS look (centered column).
 *   - `docs`    — a documentation site: left sidebar nav tree + article.
 *   - `blog`    — a blog: post cards on the home, article on the post page.
 */
export type CmsVariant = 'default' | 'docs' | 'blog'

/**
 * Per-app theme. Lets each migration target look like the CMS it came from
 * without forking the core routes — the same engine reads `theme` and skins
 * its public shell accordingly. All optional: omit `theme` for the default
 * TanStack CMS look.
 */
export interface CmsTheme {
  /** Brand/site name shown in the header. Defaults to `TanStack CMS`. */
  name?: string
  /** Short tagline shown beside the brand / on the home hero. */
  tagline?: string
  /** Public layout family (see `CmsVariant`). Defaults to `default`. */
  variant?: CmsVariant
  /** Footer note (e.g. "Proudly powered by WordPress"). */
  footer?: string
  /**
   * CSS custom-property overrides, keyed WITHOUT the `--cms-` prefix
   * (e.g. `{ accent: '#4080ff', 'font-body': 'Inter, sans-serif' }`). See
   * `DEFAULT_TOKENS` in `lib/theme.ts` for the full set of known tokens.
   */
  tokens?: Record<string, string>
  /**
   * `<link>` hrefs injected into <head> — e.g. a Google Fonts stylesheet so a
   * theme's `font-body` is actually loaded.
   */
  fontLinks?: Array<string>
}

/** Optional pluggable AI adapter factories for `@tanstack/ai`. */
/**
 * AI models, as `@tanstack/ai` adapters. Nothing is built in: without an
 * adapter the AI features are hidden. Factories run on the server only and
 * may be async, so the provider SDK can be loaded with `import()` and kept
 * out of the browser bundle. Return null to disable (e.g. no API key).
 *
 * ```ts
 * ai: {
 *   textAdapter: async () => {
 *     if (!process.env.ANTHROPIC_API_KEY) return null
 *     const { anthropicText } = await import('@tanstack/ai-anthropic')
 *     return anthropicText('claude-sonnet-4-6')
 *   },
 * }
 * ```
 */
/**
 * Named conversational agent definition (`defineCms({ ai: { agents } })`).
 * Invoked via `agentChat({ agent: '<name>', messages })` or `runAgent(name, messages)`.
 */
export interface CmsAgentConfig {
  /** Recorded on staged writes. Defaults to `name` (`content-agent` for the default agent). */
  actor?: string
  /** System instructions (replaces the default content-agent prompt unless `extendDefaultInstructions` is true). */
  instructions?: string | ((ctx: CmsOpContext) => string | Promise<string>)
  /** When true, prepend the built-in content-agent system prompt (collections + blocks brief). Default: false. */
  extendDefaultInstructions?: boolean
  /** Agent loop iteration cap (`maxIterations`). Default: 10. */
  maxIterations?: number
  /** Built-in CMS toolset to attach: `'all'` (default), `'read'` (read ops only), or `'none'`. */
  toolset?: 'all' | 'read' | 'none'
  /** Additional `@tanstack/ai` tools available only to this agent. */
  tools?: (ctx: CmsOpContext) => Array<unknown> | Promise<Array<unknown>>
}

/**
 * The `@tanstack/ai` bits the engine needs to expose CMS ops as agent tools.
 * Injected via `defineCms({ ai: { runtime } })` so core never imports
 * `@tanstack/ai` itself — use `aiRuntime()` from `@tanstack/cms-core/ai`.
 * `toolDefinition` is typed opaquely here (keeping core config free of
 * `@tanstack/ai` types); the server-only agent-tools builder narrows it.
 */
export interface CmsAiRuntime {
  /** `@tanstack/ai`'s `toolDefinition`. */
  toolDefinition: unknown
}

/**
 * A `CmsAiRuntime`, or a (server-only) provider that returns one. Use the
 * provider form in an app whose config is imported on the client (e.g. a
 * TanStack Start admin) so `@tanstack/ai` stays out of the client bundle:
 * `runtime: createServerOnlyFn(async () => (await import('@tanstack/cms-core/ai')).aiRuntime())`.
 * A headless/server-only config can pass `aiRuntime()` directly.
 */
export type CmsAiRuntimeInput =
  | CmsAiRuntime
  | (() => CmsAiRuntime | Promise<CmsAiRuntime>)

export interface CmsAiConfig {
  /**
   * The `@tanstack/ai` runtime used to build agent tools (required for agent
   * tools / MCP / the content agent). Supply with `aiRuntime()` from
   * `@tanstack/cms-core/ai` — directly in a server-only config, or behind a
   * server-only provider when the config is also imported on the client.
   */
  runtime?: CmsAiRuntimeInput
  /** A `@tanstack/ai` text adapter (OpenAI, Anthropic, Gemini, Ollama, …). */
  textAdapter?: () => unknown
  /** A `@tanstack/ai` image adapter; it must accept an input image to support edits. */
  imageAdapter?: () => unknown
  /** Additional server-only instructions for the conversational agent. */
  agentInstructions?: string | ((ctx: CmsOpContext) => string | Promise<string>)
  /** Named conversational agents with custom actors, prompts, iteration caps, and toolsets. */
  agents?: Record<string, CmsAgentConfig>
}

/**
 * A single editorial notification, handed to `notifications.notify`. A thin,
 * provider-agnostic envelope over the events that trigger it — enough for an
 * app to send an email/Slack message, with no CMS internals leaking in.
 */
export interface CmsNotification {
  /**
   * Why the notification fired:
   * - `review.submitted` — a write entered the review queue.
   * - `document.assigned` — a document was assigned to a user.
   */
  type: 'review.submitted' | 'document.assigned'
  collection: string
  documentId: string
  /** Who caused it (the proposer / the person who assigned). */
  actor: string
  /** The user the notification is addressed to (the assignee), when there is one. */
  recipient?: string
  /** A short human-readable summary, safe to use as an email subject. */
  title: string
  /** ISO timestamp. */
  at: string
}

/**
 * Editorial notifications seam. Plug in email/Slack by supplying `notify`; it
 * is invoked off the write path (from an async event handler) when work enters
 * review or is assigned to someone, so it never blocks or fails a write. Ship
 * nothing and the engine logs each notification to the configured logger.
 *
 * ```ts
 * defineCms({
 *   notifications: {
 *     notify: async (n) => {
 *       if (n.type === 'document.assigned' && n.recipient)
 *         await sendEmail(n.recipient, n.title)
 *     },
 *   },
 * })
 * ```
 */
export interface CmsNotificationsConfig {
  notify?: (notification: CmsNotification) => void | Promise<void>
  /** Fire on review submission. Default true. */
  onReviewSubmitted?: boolean
  /** Fire on assignment. Default true. */
  onAssigned?: boolean
}

/** A role-scoped static token accepted on `/api/mcp`. */
export interface CmsMcpKeyConfig {
  /** Bearer token (or a server-only factory returning it, so secrets stay out of client bundles). */
  key: string | (() => string | undefined)
  /** CMS role this key acts as (must have `agent.use`). */
  role: string
  /** Optional human-readable label (and default agent slug). */
  label?: string
}

/** Context passed to `CmsReviewConfig.autoApprove`. */
export interface CmsReviewAutoApproveContext {
  collection: string
  docId: string
  type: 'create' | 'update' | 'delete'
  actor: string
  source: 'agent' | 'draft' | 'review'
}

/** Optional review-queue behaviour (`defineCms({ review })`). */
export interface CmsReviewConfig {
  /**
   * When true (or when the predicate returns true), staged writes (`source !== 'draft'`)
   * are immediately approved as actor `auto-approve`, preserving revisions,
   * audit log entries, and event delivery without waiting in `/review`.
   */
  autoApprove?:
    | boolean
    | ((ctx: CmsReviewAutoApproveContext) => boolean | Promise<boolean>)
}

/** Optional authentication settings for the HTTP MCP endpoint (`/api/mcp`). */
export interface CmsMcpConfig {
  /**
   * A shared Bearer token accepted on `/api/mcp` (also `CMS_MCP_API_KEY`).
   * Prefer per-client CMS API keys, which can be revoked and scoped.
   */
  apiKey?: string
  /** Role the shared `apiKey` acts as. Default `author` (read, and stage writes for review). */
  apiKeyRole?: string
  /**
   * Additional role-scoped static keys accepted on `/api/mcp` (e.g. a read-only
   * key mapped to a custom role with `['content.read', 'agent.use']` alongside
   * a full `author` key).
   */
  keys?: ReadonlyArray<CmsMcpKeyConfig>
  /** Set to `false` to let anyone use `/api/mcp` as an `author`. Default: authentication required. */
  requireAuth?: boolean
}

export interface CmsConfig {
  /**
   * Content collections (`[post, author]`). Each is addressed by its
   * `name`, which must be unique; the resolved config (`defineCms`'s return,
   * `getCmsConfig()`) exposes them as a map keyed by name.
   */
  collections: ReadonlyArray<Collection>
  /** The block palette available to `blocks` fields. */
  blockTypes: Array<BlockType>
  /**
   * App-defined operations (see `defineOp`), served over Start, HTTP, and
   * OpenAPI next to the built-ins, and as agent tools when marked `agent`.
   */
  ops?: ReadonlyArray<CmsOpDefinition>
  /** Custom field types (see `defineFieldType`), usable as `Field.type`. */
  fieldTypes?: ReadonlyArray<FieldTypeDefinition>
  /**
   * Directory for the default SQLite store (`cms.db`) and local media. Defaults
   * to `$CMS_DATA_DIR`, then `.data` under the process cwd (i.e. the app being run).
   */
  dataDir?: string
  /** Optional initial content, written on first run when no store exists. */
  seed?: SeedStore
  /** Optional public-site theme (branding + colors + layout family). */
  theme?: CmsTheme
  /**
   * Optional pluggable authentication & authorization provider (Better Auth,
   * Google OAuth, Clerk, or `createMockAuth()` for demos).
   */
  auth?: CmsAuthConfig
  /**
   * Custom roles, or overrides of the built-in `viewer` / `author` /
   * `editor` / `admin` permission sets.
   */
  roles?: Record<string, ReadonlyArray<Permission>>
  /**
   * Treat every request as a local admin when no `auth` is configured.
   * Default: true only when `NODE_ENV` is `development` or `test`. Anywhere
   * else (including an unset `NODE_ENV`) an app without `auth` has no admin
   * access unless this is set (demos only).
   */
  dev?: boolean
  /** Optional `@tanstack/ai` text and image adapter configuration. */
  ai?: CmsAiConfig
  /** Opt in to persisted code-mode pages/reports using a CMS content collection. */
  interfaces?: {
    collection: string
    /**
     * The sandbox runtime that runs interface code. Required when `interfaces`
     * is set, so core never imports the isolate/code-mode packages itself:
     * `import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'`
     * then `runtime: quickjsInterfaceRuntime()`.
     */
    runtime: InterfaceRuntimeInput
    /** Resolve the schedule owner's CURRENT access; null suspends execution. Server-only. */
    scheduleSession?: (
      userId: string,
    ) => CmsSession | null | Promise<CmsSession | null>
  }
  /** Optional MCP server security configuration. */
  mcp?: CmsMcpConfig
  /** Optional review-queue behaviour (e.g. `autoApprove`). */
  review?: CmsReviewConfig
  /**
   * The document state strategy every collection follows unless it sets its
   * own: how saves, submissions, approvals and imports reach the live
   * document. Defaults to `reviewStrategy({ autoApprove: review.autoApprove })`.
   */
  documentState?: AnyDocumentStateStrategy
  /**
   * How a publish reaches the public, app-wide (no per-collection override; a
   * release is site-atomic). `livePublishing()` (the default) makes a publish
   * live immediately; `releasedPublishing()` marks it pending until a single
   * `goLive` applies every pending change across all collections at once.
   */
  publishing?: PublishingStrategy
  /**
   * Persistence backend — required (the engine has no built-in default, so core
   * never imports a storage package). For the embedded Postgres engine (PGlite):
   * `import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'`
   * then `storage: createPgliteStorage` (a {@link StorageFactory} the engine
   * hands the resolved `<dataDir>/pglite`). Use `createPostgresStorage({...})`
   * against a server for production (D12). May also be a ready `StorageAdapter`.
   */
  storage?: StorageAdapter | StorageFactory
  /**
   * Media byte store. Defaults to `createLocalMedia()` at `<dataDir>/uploads`. See
   * `@tanstack/cms-core/media` and `@tanstack/cms-media-s3`.
   */
  media?: MediaAdapter
  /** Upload limits and policy. */
  uploads?: CmsUploadsConfig
  /** Built-in asset collection settings (name / label override). */
  assets?: CmsAssetsConfig
  /** CSRF origin checks and rate limits. */
  security?: CmsSecurityConfig
  /** Sitemap, robots.txt, and redirects. */
  seo?: CmsSeoConfig
  /** HTTP callbacks on publish / unpublish / delete (and optionally every change). */
  webhooks?: Array<CmsWebhook>
  /**
   * Durable async event handlers (see `defineEventHandler`). Each runs after
   * commit, off the write path, with at-least-once delivery and retries.
   */
  eventHandlers?: ReadonlyArray<EventHandlerDefinition>
  /** Async event delivery settings (dispatch mode, retries, batch size). */
  events?: CmsEventsConfig
  /**
   * Editorial notifications seam (email / Slack / …). Wired to the review and
   * assignment events; `notify` runs off the write path. Default: log only.
   */
  notifications?: CmsNotificationsConfig
  /** Admin UI mount point and translations. */
  admin?: CmsAdminConfig
  /**
   * Content locales. When set, a document's `locale` must be one of these
   * codes and the admin offers them (plus "Add translation"); when unset,
   * the admin hides locale controls and `locale` is free-form.
   */
  i18n?: CmsI18nConfig
  /**
   * Where the server reports failures it handles itself (webhook deliveries,
   * auth adapter errors, unexpected API errors). Default `console`.
   */
  logger?: CmsLogger
  /**
   * Bundles of collections, block types, field types, operations, admin nav
   * items, and event listeners (see `definePlugin`). `defineCms` merges them
   * into the config; a name that's already taken throws.
   */
  plugins?: ReadonlyArray<CmsPlugin>
}

/**
 * A config after `defineCms` / `createCms` resolved it: plugins merged, the
 * built-in asset collection added, and `collections` keyed by name.
 */
export type ResolvedCmsConfig = Omit<CmsConfig, 'collections'> & {
  collections: Record<string, Collection>
}

/** A link a plugin adds to the admin navigation. */
export interface CmsAdminNavItem {
  label: string
  /** Admin route path such as `/analytics`; the admin base path is prepended. */
  to: string
  /** Show the link only to sessions with this permission. Default `content.read`. */
  permission?: Permission
}

/**
 * The definition part of a plugin (`definePluginDefinition`): pure data that
 * routing and the admin read. Everything but `name` is optional.
 */
export interface CmsPluginDefinition<
  TCollections extends ReadonlyArray<Collection> = ReadonlyArray<Collection>,
> {
  /** Unique within the app; shown in error messages. */
  name: string
  collections?: TCollections
  adminNav?: ReadonlyArray<CmsAdminNavItem>
  /**
   * Route nodes from `@tanstack/virtual-file-routes` (`route()`,
   * `physical()`). The router is built at compile time, so these are read by
   * `createRoutes(definition)` in `vite.config.ts` (through the definition's
   * `pluginRoutes()`), not by `defineCms`.
   * Paths are absolute; use `adminRoutes` for admin pages.
   */
  routes?: ReadonlyArray<object>
  /**
   * Like `routes`, but mounted under the admin base path, so `route('/analytics', …)`
   * serves the `adminNav` link `{ to: '/analytics' }` at `/admin/analytics`
   * when `admin.basePath` is `/admin`.
   */
  adminRoutes?: ReadonlyArray<object>
}

/** The runtime part of a plugin: what runs on the server or renders. */
export interface CmsPluginRuntime {
  blockTypes?: ReadonlyArray<BlockType>
  fieldTypes?: ReadonlyArray<FieldTypeDefinition>
  ops?: ReadonlyArray<CmsOpDefinition>
  /** Durable async event handlers contributed by the plugin. */
  eventHandlers?: ReadonlyArray<EventHandlerDefinition>
  /** Called on the server for every content event (see `onCmsEvent`). Errors are ignored. */
  onEvent?: (event: CmsEvent) => void
}

/**
 * A reusable slice of CMS configuration: a plugin definition plus its
 * runtime (see `definePlugin`).
 */
export interface CmsPlugin<
  TCollections extends ReadonlyArray<Collection> = ReadonlyArray<Collection>,
>
  extends CmsPluginDefinition<TCollections>, CmsPluginRuntime {
  /** The definition `definePlugin` was given; set by `definePlugin`. */
  readonly definition?: CmsPluginDefinition<TCollections>
}

/**
 * A plugin: its definition (`definePluginDefinition`, pure data that
 * `cms.definition.ts` lists) and its runtime (ops, event handlers, block and
 * field types). Register the definition with `defineCmsDefinition({ plugins })`
 * and the plugin with the runtime config's `plugins`; a single
 * `defineCms(config)` takes the plugin alone.
 *
 * ```ts
 * export const analytics = definePlugin({
 *   definition: analyticsDefinition,
 *   runtime: { ops: [trackOp], eventHandlers: [rollup] },
 * })
 * ```
 */
export function definePlugin<
  const TCollections extends ReadonlyArray<Collection> = readonly [],
>(plugin: {
  definition: CmsPluginDefinition<TCollections>
  runtime?: CmsPluginRuntime
}): CmsPlugin<TCollections> {
  const { definition, runtime = {} } = (plugin ?? {}) as Partial<typeof plugin>
  if (typeof definition !== 'object' || definition === null) {
    throw new TypeError(
      'definePlugin({ definition, runtime }): move `name`, `collections`, ' +
        '`adminNav`, `routes`, and `adminRoutes` into ' +
        '`definition: definePluginDefinition({ … })` and the rest into ' +
        '`runtime` (`pnpm codemod definition-split` does this).',
    )
  }
  for (const key of PLUGIN_DEFINITION_KEYS) {
    if (Reflect.get(runtime, key) !== undefined) {
      throw new TypeError(
        `Plugin "${definition.name}": \`${key}\` belongs to the plugin's ` +
          'definition, not its runtime.',
      )
    }
  }
  for (const key of PLUGIN_RUNTIME_KEYS) {
    if (Reflect.get(definition, key) !== undefined) {
      throw new TypeError(
        `Plugin "${definition.name}": \`${key}\` belongs to the plugin's ` +
          'runtime, not its definition.',
      )
    }
  }
  return { ...definition, ...runtime, definition }
}

export interface CmsAdminConfig {
  /**
   * URL prefix the admin routes are mounted under (e.g. `/admin`).
   * `createRoutes(definition)` mounts them there, and the admin's links,
   * redirects, and `robots.txt` use it. Defaults to `''` (the admin lives at
   * `/content`, `/edit/…`, `/review`, …).
   */
  basePath?: string
  /** BCP 47 locale of the admin UI (dates, numbers). Defaults to `en`. */
  locale?: string
  /**
   * Overrides for admin UI strings, keyed by message id (see
   * `defaultAdminMessages` in `@tanstack/cms-ui-react`). `{name}`
   * placeholders are interpolated.
   */
  messages?: Record<string, string>
}

type LogFn = (message: string, ...details: Array<unknown>) => void

/** A `console`-compatible logger (pino, winston, and most others fit). */
export interface CmsLogger {
  info?: LogFn
  warn: LogFn
  error: LogFn
}

/** The configured `defineCms({ logger })`, or `console`. */
export function cmsLogger(): Required<CmsLogger> {
  let logger: CmsLogger | undefined
  try {
    logger = getCmsConfig().logger
  } catch {
    logger = undefined
  }
  if (!logger) return console
  return {
    info: logger.info?.bind(logger) ?? (() => {}),
    warn: logger.warn.bind(logger),
    error: logger.error.bind(logger),
  }
}

export interface CmsLocale {
  /** BCP 47 tag stored on documents (`en`, `pt-BR`, …). */
  code: string
  /** Name shown in the admin. Defaults to `code`. */
  label?: string
  /**
   * Locale(s) a read falls back to when this locale has no value for a
   * field-level localized field — a code or an ordered list, applied
   * transitively (`en-GB → en → defaultLocale`). When omitted, the fallback is
   * derived from the BCP-47 parent tags (`en-GB → en`), then the default
   * locale. The default locale is always tried last regardless.
   */
  fallback?: string | ReadonlyArray<string>
}

export interface CmsI18nConfig {
  locales: ReadonlyArray<CmsLocale>
  /** Locale of documents without one. Defaults to the first configured locale. */
  defaultLocale?: string
}

/** Configured content locales, or `undefined` when `defineCms({ i18n })` is unset. */
export function contentLocales():
  | { locales: ReadonlyArray<CmsLocale>; defaultLocale: string }
  | undefined {
  let i18n: CmsI18nConfig | undefined
  try {
    i18n = getCmsConfig().i18n
  } catch {
    return undefined
  }
  if (!i18n?.locales.length) return undefined
  return {
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale ?? (i18n.locales[0] as CmsLocale).code,
  }
}

export interface CmsSeoConfig {
  /**
   * Absolute site origin for sitemap and robots URLs (e.g.
   * `https://example.com`). Defaults to the request's origin.
   */
  siteUrl?: string
  /** Serve `/sitemap.xml`. Default true. */
  sitemap?: boolean
  /** `robots.txt` body, or extra `Disallow` paths added to the default. */
  robots?: string | { disallow?: Array<string> }
  /** Collection holding redirects. Default `redirect` (see `redirectsCollection`). */
  redirectsCollection?: string
}

/**
 * A committed content change, named like the durable `document.*` events.
 * `document.created` / `document.updated`: every create or update commit,
 * live or not. `document.published`: a document went live.
 * `document.unpublished`: it came down. `document.deleted`: it was deleted.
 */
export type CmsContentEvent =
  | 'document.created'
  | 'document.updated'
  | 'document.published'
  | 'document.unpublished'
  | 'document.deleted'

/** An event name a webhook `events` list or an `onCmsEvent` filter accepts. */
export type CmsWebhookEvent = CmsContentEvent

/**
 * The short event names removed in favour of `document.*`, with their
 * replacements. `update` meant `document.updated` of a document that stayed
 * live; a webhook without `events` still gets that set by default.
 */
const REMOVED_EVENT_NAMES: Record<string, string> = {
  publish: "'document.published'",
  unpublish: "'document.unpublished'",
  delete: "'document.deleted'",
  change: "'document.created' and 'document.updated'",
  update: "'document.updated' (or no `events`, for updates of live documents)",
}

/**
 * Throw for a removed short event name (`publish`, `change`, …), naming its
 * `document.*` replacement. `where` prefixes the message.
 *
 * @internal
 */
export function assertEventNames(
  where: string,
  names: ReadonlyArray<string>,
): void {
  for (const name of names) {
    const replacement = Object.hasOwn(REMOVED_EVENT_NAMES, name)
      ? REMOVED_EVENT_NAMES[name]
      : undefined
    if (replacement)
      throw new Error(
        `${where}: the event name '${name}' was removed; use ${replacement}. \`pnpm codemod event-names\` rewrites them.`,
      )
  }
}

/** A content change, as delivered to `onCmsEvent` listeners, plugins, and webhooks. */
export interface CmsEvent {
  event: CmsContentEvent
  collection: string
  id: string
  actor: string
  /** ISO timestamp of the emit. */
  at: string
  /** The document after the change. Absent on `delete`. */
  doc?: Doc
}

/** A value resolved on the server only, so secrets stay out of client bundles. */
type ServerValue = string | (() => string | undefined)

export interface CmsWebhook {
  /** Endpoint to POST to. */
  url: ServerValue
  /**
   * Events to send. Default: what a public site shows changing —
   * `document.published`, `document.unpublished`, `document.deleted`, and
   * `document.updated` while the document stays live.
   */
  events?: Array<CmsWebhookEvent>
  /** Only these collections. Default all. */
  collections?: Array<string>
  /**
   * HMAC-SHA256 signing secret. Use a function (`() => process.env.X`) so it
   * is only read on the server: `cms.config.ts` is also bundled for the
   * browser.
   */
  secret?: ServerValue
  /** Extra request headers. */
  headers?: Record<string, string>
}

export interface CmsRateLimit {
  /** Requests allowed per window. */
  limit: number
  /** Window length in milliseconds. */
  windowMs: number
}

/**
 * Counts hits per key. The default is in-process memory, which is per
 * instance; supply a shared store (Redis, etc.) when running several.
 */
export interface RateLimitStore {
  /** Record a hit and return the count in the current window. */
  hit: (key: string, windowMs: number) => number | Promise<number>
}

export interface CmsSecurityConfig {
  /**
   * Extra origins (e.g. `https://admin.example.com`) allowed to make
   * cookie-authenticated writes. Same-origin requests are always allowed.
   */
  allowedOrigins?: ReadonlyArray<string>
  /** Turn off the CSRF origin check (not recommended). */
  disableCsrfCheck?: boolean
  /**
   * Accept `X-Forwarded-Host` as the site's host in the CSRF origin check.
   * Enable only behind a proxy that sets (or strips) the header and rewrites
   * `Host`. Default `false`.
   */
  trustForwardedHost?: boolean
  /**
   * The client IP rate limits count against when there is no API key or
   * user. Default: the first `X-Forwarded-For` hop, then `X-Real-IP`, then
   * `CF-Connecting-IP`; those headers are only trustworthy when your edge
   * overwrites them, so supply this to read the address your platform
   * vouches for.
   */
  clientIp?: (request: Request) => string | null | undefined
  /**
   * Per-client limits, keyed by API key, user, or IP. Set a bucket to `false`
   * to disable it. Defaults: ai 30/min, upload 60/min, mcp 300/min,
   * auth (failed API key attempts) 20/min, transform (uncached image
   * transforms) 120/min.
   */
  rateLimits?: Partial<
    Record<
      'ai' | 'upload' | 'mcp' | 'auth' | 'transform' | 'preview',
      CmsRateLimit | false
    >
  >
  rateLimitStore?: RateLimitStore
  /** Largest JSON request body the HTTP API and MCP accept. Default 4 MiB. */
  maxJsonBytes?: number
  /**
   * Open `/api/cms/v1/events` streams allowed per instance (`max`, default
   * 1000) and per client (`perClient`: API key, user, or IP; default 10).
   */
  eventStreams?: { max?: number; perClient?: number }
}

/** Built-in asset-collection settings. */
export interface CmsAssetsConfig {
  /** Name of the asset collection. Default `asset`. */
  collection?: string
  /** Human label shown in the admin. Default `Assets`. */
  label?: string
  /**
   * The reconciliation job that deletes blobs with no backing asset document
   * (and asset docs whose blob lingered after a crash). Reuses the event/cron
   * dispatcher, so it needs `events.dispatch: 'auto'` (the default) or a cron
   * that calls `runEventDispatch()`.
   */
  orphanSweep?: CmsOrphanSweepConfig
}

/** Settings for the asset orphan-sweep reconciliation job. */
export interface CmsOrphanSweepConfig {
  /**
   * Enable the scheduled sweep. Default `false` — opt-in, because it deletes
   * bytes. `sweepAssetOrphans()` can always be called manually regardless.
   */
  enabled?: boolean
  /**
   * 5-field UTC cron for the scheduled sweep. Default `17 4 * * *`
   * (04:17 daily, off the top of the hour to avoid thundering herds).
   */
  schedule?: string
  /**
   * Minimum age, in milliseconds, a blob must reach before it is eligible for
   * deletion — a safety window so a freshly uploaded blob whose asset-document
   * commit is still in flight (or a crash recovery) is never swept. Default 24h.
   */
  graceMs?: number
  /**
   * Hard cap on blobs deleted per run, so a misconfiguration can't wipe a
   * whole bucket in one pass. Default 1000.
   */
  maxDeletesPerRun?: number
}

export interface CmsUploadsConfig {
  /** Largest accepted upload in bytes. Default 10 MiB. */
  maxBytes?: number
  /** Accept SVG uploads (sanitized: scripts, handlers, external refs removed). Default true. */
  allowSvg?: boolean
  /**
   * Accepted upload types. Defaults to images plus common video/audio/PDF and
   * document formats (see `DEFAULT_ACCEPT_EXTS`). Narrow by listing media
   * kinds (`'image' | 'video' | 'audio' | 'doc'`) and/or individual lowercase
   * file extensions (`'mp4'`, `'pdf'`, …); an upload is accepted when its
   * sniffed kind or extension is in the list. `images-only` restores the
   * pre-1.0 behaviour. An empty array rejects everything.
   */
  accept?: 'all' | 'images-only' | Array<MediaKind | string>
}

/**
 * Module augmentation target for end-to-end CMS types. `cms` may be the light
 * definition (`defineCmsDefinition`), the `defineCms` result, or the config
 * passed to it:
 *
 * ```ts
 * declare module '@tanstack/cms-core' {
 *   interface Register {
 *     cms: typeof definition
 *   }
 * }
 * ```
 */
export interface Register {
  // cms: typeof definition
}

/**
 * Turn a config's `collections` array (`defineCms({ collections: [post] })`)
 * into a map keyed by each collection's `name` literal, the way the runtime
 * addresses them. A map (a resolved config's `collections`) passes through,
 * and a non-tuple array yields a loose string-keyed map.
 */
export type CollectionsByName<C> =
  C extends ReadonlyArray<unknown>
    ? {
        [
          K in C[number] as K extends { name: infer N extends string }
            ? N
            : never
        ]: K
      }
    : C

/**
 * A definition's config as the resolved config would type it: collections,
 * plugin collections included, keyed by name.
 */
type ResolvedDefinitionConfig<TConfig extends CmsDefinitionConfig> = Omit<
  TConfig,
  'collections'
> & {
  collections: CollectionsByName<TConfig['collections']> &
    PluginCollections<TConfig>
}

/**
 * The registered CMS (`Register['cms']`) as a config, a definition read
 * through its `config`, or `unknown` when nothing is registered.
 */
type RegisteredCms = Register extends { cms: infer T }
  ? T extends CmsDefinition<infer TConfig>
    ? ResolvedDefinitionConfig<TConfig>
    : T
  : unknown

/**
 * Collections of the registered CMS keyed by name, or a loose record when
 * none is registered. `Register['cms']` may be the definition, the
 * `defineCms` result, or the config passed to it.
 */
export type RegisteredCollections = RegisteredCms extends {
  collections: infer C
}
  ? CollectionsByName<C>
  : Record<string, Collection>

export type RegisteredCollectionName = Extract<
  keyof RegisteredCollections,
  string
>

/** The inferred document type of a registered collection (`Doc` otherwise). */
export type RegisteredDoc<C extends string> =
  C extends keyof RegisteredCollections
    ? RegisteredCollections[C] extends Collection
      ? InferDoc<RegisteredCollections[C]>
      : Doc
    : Doc

/**
 * Turn the app's `ops` tuple (`defineCms({ ops: [opA, opB] })`) into a map
 * keyed by each op's `name` literal. Mirrors how the runtime addresses ops by
 * name (`client.call('myOp', …)`), so the call surface can infer input/output
 * from the matching definition. A non-tuple (unknown/loose) `ops` yields an
 * empty map, keeping the untyped fallback in play.
 */
type OpsByName<Ops> =
  Ops extends ReadonlyArray<unknown>
    ? {
        [
          Op in Ops[number] as Op extends { name: infer N extends string }
            ? N
            : never
        ]: Op
      }
    : Record<never, never>

/**
 * App-defined ops of the registered CMS (see `Register`), keyed by op name, or
 * an empty map when none is registered. The app-ops analogue of
 * `RegisteredCollections`.
 */
export type RegisteredOps = RegisteredCms extends { ops: infer O }
  ? OpsByName<O>
  : Record<never, never>

/** The names of the registered app ops (`defineCms({ ops })`). */
export type RegisteredOpName = Extract<keyof RegisteredOps, string>

/**
 * The inferred input type of a registered app op (`unknown` otherwise). Derived
 * from the op definition's `input` Standard Schema, exactly like built-in ops'
 * `OpInput`. Reuses `OpInputOf`, so a zod `input` infers its pre-parse type.
 */
export type RegisteredOpInput<N extends string> = N extends keyof RegisteredOps
  ? RegisteredOps[N] extends { input: StandardSchemaV1 }
    ? OpInputOf<RegisteredOps[N]>
    : unknown
  : unknown

/**
 * The inferred output (resolved) type of a registered app op (`unknown`
 * otherwise). Taken from the op definition's `run` return (`CmsOpDefinition`'s
 * second type parameter), falling back to the parsed input via `OpOutputOf`
 * only when the definition exposes no distinct output type.
 */
export type RegisteredOpOutput<N extends string> = N extends keyof RegisteredOps
  ? RegisteredOps[N] extends CmsOpDefinition<infer _I, infer TOutput>
    ? Awaited<TOutput>
    : RegisteredOps[N] extends { input: StandardSchemaV1 }
      ? OpOutputOf<RegisteredOps[N]>
      : unknown
  : unknown

const GLOBAL_CONFIG_KEY = '__tanstack_cms_config__' as const

type GlobalWithCms = typeof globalThis & {
  [GLOBAL_CONFIG_KEY]?: ResolvedCmsConfig
}

export interface AsyncConfigStorageHook {
  getStore: () => ResolvedCmsConfig | undefined
  run: <T>(config: ResolvedCmsConfig, fn: () => T) => T
}

let current: ResolvedCmsConfig | null = null
let asyncConfigHook: AsyncConfigStorageHook | null = null
const syncConfigStack: Array<ResolvedCmsConfig> = []

/**
 * Register an `AsyncLocalStorage`-backed hook (called automatically when
 * `@tanstack/cms-core/server` is imported) so `runWithCmsConfig` isolates
 * concurrent async requests on the server.
 */
export function registerAsyncConfigStorage(hook: AsyncConfigStorageHook): void {
  asyncConfigHook = hook
}

type UnionToIntersection<U> = (
  U extends unknown ? (x: U) => void : never
) extends (x: infer I) => void
  ? I
  : never

type PluginCollections<TConfig> = TConfig extends {
  plugins: ReadonlyArray<infer P>
}
  ? UnionToIntersection<
      P extends { collections?: infer C }
        ? C extends ReadonlyArray<Collection>
          ? CollectionsByName<C>
          : never
        : never
    >
  : unknown

/**
 * The resolved form of `TConfig`: its `collections` array, plus its plugins'
 * collections, as a map keyed by name.
 */
export type WithPlugins<TConfig extends CmsConfig> = Omit<
  TConfig,
  'collections'
> & {
  collections: CollectionsByName<TConfig['collections']> &
    PluginCollections<TConfig>
}

const withPlugins = new WeakMap<CmsConfig, ResolvedCmsConfig>()
const merged = new WeakSet<object>()
/** The name-keyed `collections` maps `applyPlugins` built. */
const resolvedCollections = new WeakSet<object>()

function claim(
  taken: Set<string>,
  kind: string,
  name: string,
  plugin: string,
): void {
  if (taken.has(name)) {
    throw new Error(`Plugin "${plugin}": ${kind} "${name}" is already defined.`)
  }
  taken.add(name)
}

/**
 * Resolve a config: key its collections by name, add the built-in asset
 * collection, and merge `config.plugins` into the collections, block types,
 * field types, and ops. Idempotent and cached, so the result is stable per
 * config; an already-resolved config is returned as is.
 */
export function applyPlugins<TConfig extends CmsConfig>(
  config: TConfig | ResolvedCmsConfig,
): WithPlugins<TConfig> {
  if (merged.has(config)) return config as WithPlugins<TConfig>
  // A copy of a resolved config (`{ ...getCmsConfig(), storage }`) shares its
  // collections map, so its plugins are already merged.
  if (resolvedCollections.has(config.collections)) {
    merged.add(config)
    return config as WithPlugins<TConfig>
  }
  const input = config as CmsConfig
  const cached = withPlugins.get(input)
  if (cached) return cached as WithPlugins<TConfig>
  const collections = collectionsByName(input.collections, 'defineCms')
  for (const [name, c] of Object.entries(collections)) {
    assertNoFieldComponents(c.fields, `defineCms: collection "${name}"`)
  }
  const blockTypes = [...(config.blockTypes ?? [])]
  for (const b of blockTypes) assertNoBlockComponent(b, 'defineCms')
  const fieldTypes = [...(config.fieldTypes ?? [])]
  for (const f of fieldTypes) assertNoFieldTypeComponents(f, 'defineCms')
  const ops = [...(config.ops ?? [])]
  const eventHandlers = [...(config.eventHandlers ?? [])]
  // The built-in `asset` collection: injected into every CMS so assets are
  // first-class documents. An app may override it by defining a collection of
  // the same name (hence the `??`), e.g. to add fields or custom access rules.
  const assetName = config.assets?.collection || DEFAULT_ASSET_COLLECTION
  collections[assetName] ??= buildAssetCollection(config.assets)

  const plugins = new Set<string>()
  const taken = {
    collection: new Set(Object.keys(collections)),
    'block type': new Set(blockTypes.map((b) => b.type)),
    'field type': new Set(fieldTypes.map((f) => f.name)),
    op: new Set(ops.map((o) => o.name)),
  }
  for (const plugin of config.plugins ?? []) {
    if (plugins.has(plugin.name)) {
      throw new Error(`Plugin "${plugin.name}" is registered twice.`)
    }
    plugins.add(plugin.name)
    const own = collectionsByName(
      plugin.collections ?? [],
      `Plugin "${plugin.name}"`,
    )
    for (const [name, collection] of Object.entries(own)) {
      assertNoFieldComponents(
        collection.fields,
        `Plugin "${plugin.name}": collection "${name}"`,
      )
      claim(taken.collection, 'collection', name, plugin.name)
      collections[name] = collection
    }
    for (const b of plugin.blockTypes ?? []) {
      assertNoBlockComponent(b, `Plugin "${plugin.name}"`)
      claim(taken['block type'], 'block type', b.type, plugin.name)
      blockTypes.push(b)
    }
    for (const f of plugin.fieldTypes ?? []) {
      assertNoFieldTypeComponents(f, `Plugin "${plugin.name}"`)
      claim(taken['field type'], 'field type', f.name, plugin.name)
      fieldTypes.push(f)
    }
    for (const o of plugin.ops ?? []) {
      claim(taken.op, 'op', o.name, plugin.name)
      ops.push(o)
    }
    for (const h of plugin.eventHandlers ?? []) {
      eventHandlers.push(h)
    }
  }
  publicPrefixes(collections, 'defineCms')
  const out: ResolvedCmsConfig = {
    ...config,
    collections,
    blockTypes,
    fieldTypes,
    ops,
    eventHandlers,
  }
  merged.add(out)
  resolvedCollections.add(collections)
  withPlugins.set(input, out)
  return out as WithPlugins<TConfig>
}

/** Admin nav links contributed by the registered plugins. */
export function pluginAdminNav(): Array<CmsAdminNavItem> {
  try {
    return (getCmsConfig().plugins ?? []).flatMap((p) => [
      ...(p.adminNav ?? []),
    ])
  } catch {
    return []
  }
}

/**
 * Run `fn` scoped to `config` without mutating the global `defineCms` singleton.
 * Useful when mounting multiple CMS instances in the same process or running
 * isolated tests in parallel.
 */
export function runWithCmsConfig<T>(
  input: CmsConfig | ResolvedCmsConfig,
  fn: () => T,
): T {
  const config: ResolvedCmsConfig = applyPlugins(input)
  if (asyncConfigHook) {
    return asyncConfigHook.run(config, fn)
  }
  syncConfigStack.push(config)
  try {
    return fn()
  } finally {
    syncConfigStack.pop()
  }
}

/**
 * Apply plugins and validate i18n — the shared construction step behind both
 * the `createCms` instance factory and the ambient `defineCms`. Pure: it reads
 * and normalizes `input` but never touches `current` or the global.
 */
function buildCmsConfig<const TConfig extends CmsConfig>(
  input: TConfig,
): WithPlugins<TConfig> {
  const config = applyPlugins(input)
  for (const hook of config.webhooks ?? [])
    assertEventNames('defineCms: webhook events', hook.events ?? [])
  const i18n = config.i18n
  if (
    i18n?.defaultLocale !== undefined &&
    !i18n.locales.some((l) => l.code === i18n.defaultLocale)
  ) {
    throw new Error(
      `defineCms: i18n.defaultLocale "${i18n.defaultLocale}" is not one of i18n.locales.`,
    )
  }
  return config
}

/** Set the given (already built) config as the ambient `defineCms` singleton. */
function setCurrentCmsConfig<TConfig extends ResolvedCmsConfig>(
  config: TConfig,
): TConfig {
  current = config
  ;(globalThis as GlobalWithCms)[GLOBAL_CONFIG_KEY] = config
  return config
}

/**
 * A CMS instance: a plugin-applied, i18n-validated config plus the scoping
 * primitives that make it usable without the ambient global. This is the
 * TanStack-idiomatic instance-based API (cf. `createRouter`, `new QueryClient`,
 * `createStore`); `defineCms` is a thin convenience layer that constructs one
 * and registers it as the global.
 */
export interface Cms<TConfigResolved = ResolvedCmsConfig> {
  /** The resolved config (plugins applied, i18n validated). */
  readonly config: TConfigResolved
  /**
   * Run `fn` with THIS instance's config scoped via `runWithCmsConfig`, so any
   * ambient engine function (`getCmsConfig`, and everything in `/server` that
   * reads it) called inside `fn` sees this instance's config. This is the
   * integration point for multi-instance / multi-tenant / isolated-test use.
   *
   * NOTE: the `/server` engine operations still read config ambiently via
   * `getCmsConfig()`; threading the instance through them directly is a
   * separate follow-up. Until then, `run()` is the escape hatch that bridges
   * an instance to those ambient functions.
   */
  run: <T>(fn: () => T) => T
  /**
   * Opt this instance in as the ambient global — the same side effect as
   * `defineCms` (sets module-level `current` and `globalThis[GLOBAL_CONFIG_KEY]`).
   * Returns the resolved config.
   */
  register: () => TConfigResolved
}

/**
 * Create a CMS instance from a definition and the runtime config that extends
 * it, or from a single config. Applies plugins and validates i18n (the same
 * construction `defineCms` does) but does NOT touch global state. Use
 * `instance.run(fn)` to scope ambient engine calls to this instance, or
 * `instance.register()` to opt in as the ambient global.
 */
export function createCms<
  const TDefinition extends CmsDefinitionConfig,
  const TRuntime extends CmsRuntimeConfig<TDefinition>,
>(
  definition: CmsDefinition<TDefinition>,
  runtime: TRuntime,
): Cms<WithPlugins<DefinedCmsConfig<TDefinition, TRuntime>>>
/** Create a CMS instance from a single config. */
export function createCms<const TConfig extends CmsConfig>(
  input: TConfig,
): Cms<WithPlugins<TConfig>>
export function createCms(
  input: CmsConfig | CmsDefinition,
  runtime?: CmsRuntimeConfig,
): Cms {
  const config = buildCmsConfig(extendDefinition(input, runtime, 'createCms'))
  return {
    config,
    run: (fn) => runWithCmsConfig(config, fn),
    register: () => setCurrentCmsConfig(config),
  }
}

/**
 * Pure identity helper for authoring a CMS config object with full literal
 * inference, decoupled from registration. No side effects — pass the result to
 * `createCms` or `defineCms` when you're ready to construct/register.
 */
export function defineCmsConfig<const TConfig extends CmsConfig>(
  input: TConfig,
): TConfig {
  return input
}

/**
 * Register the CMS content model. Call once, at app startup. A thin convenience
 * layer over `createCms(...).register()`: builds the instance (apply plugins,
 * validate i18n) and opts it in as the ambient global.
 *
 * Takes a light definition (`defineCmsDefinition`) and the runtime config
 * that extends it. The runtime config holds everything the definition doesn't
 * (`auth`, `storage`, `ai`, `ops`, `eventHandlers`, `seed`, …), plus the
 * server-bound hooks and access of its collections, keyed by name, and the
 * runtime of its plugins:
 *
 * ```ts
 * defineCms(definition, {
 *   auth,
 *   collections: { post: { hooks: { afterChange: audit } } },
 *   plugins: [analytics],
 * })
 * ```
 */
export function defineCms<
  const TDefinition extends CmsDefinitionConfig,
  const TRuntime extends CmsRuntimeConfig<TDefinition>,
>(
  definition: CmsDefinition<TDefinition>,
  runtime: TRuntime,
): WithPlugins<DefinedCmsConfig<TDefinition, TRuntime>>
/**
 * Register the CMS from a single config. Fine when the config is already
 * light; otherwise split it with `defineCmsDefinition`.
 */
export function defineCms<const TConfig extends CmsConfig>(
  input: TConfig,
): WithPlugins<TConfig>
export function defineCms(
  input: CmsConfig | CmsDefinition,
  runtime?: CmsRuntimeConfig,
): ResolvedCmsConfig {
  return createCms(extendDefinition(input, runtime, 'defineCms')).register()
}

type DefinitionKey = (typeof DEFINITION_KEYS)[number]

/**
 * The server-bound half of a collection, attached by name in the runtime
 * config: hooks, access rules, and a storage adapter that import server
 * code, so they can't sit in `cms.definition.ts`. Pure hooks and role lists
 * can stay on the collection; a hook, access action, or `storage` set in
 * both places throws.
 */
export interface CmsCollectionRuntime<TDoc = Doc> {
  hooks?: CollectionHooks<TDoc>
  access?: CollectionAccess
  /** Per-collection storage (see `Collection.storage`). */
  storage?: StorageAdapter
}

/** The runtime `collections` map for a definition: its collection names to their runtime halves. */
export type CmsRuntimeCollections<
  TDefinition extends CmsDefinitionConfig = CmsDefinitionConfig,
> = {
  [
    K in keyof ResolvedDefinitionConfig<TDefinition>['collections']
  ]?: CmsCollectionRuntime<
    ResolvedDefinitionConfig<TDefinition>['collections'][K] extends Collection
      ? InferDoc<ResolvedDefinitionConfig<TDefinition>['collections'][K]>
      : Doc
  >
}

/**
 * The runtime part of a CMS config, passed next to a definition to
 * `defineCms(definition, runtime)`: everything the definition doesn't hold.
 * `collections` attaches server-bound hooks and access by collection name.
 * `plugins` takes `definePlugin` results: each replaces the definition's
 * plugin of the same name, and a plugin without collections or routes may
 * appear here alone. `admin` stays in the definition.
 */
export type CmsRuntimeConfig<
  TDefinition extends CmsDefinitionConfig = CmsDefinitionConfig,
> = Omit<CmsConfig, DefinitionKey> & {
  admin?: never
  collections?: CmsRuntimeCollections<TDefinition>
  plugins?: ReadonlyArray<CmsPlugin>
}

/** The full config `defineCms(definition, runtime)` builds from its two halves. */
export type DefinedCmsConfig<
  TDefinition extends CmsDefinitionConfig,
  TRuntime extends object,
> = Extract<TDefinition & Omit<TRuntime, DefinitionKey>, CmsConfig>

/** The single config behind `defineCms(config)` or `defineCms(definition, runtime)`. */
function extendDefinition(
  input: CmsConfig | CmsDefinition,
  runtime: CmsRuntimeConfig | undefined,
  owner: string,
): CmsConfig {
  if (!isCmsDefinition(input)) {
    if (runtime !== undefined) {
      throw new TypeError(
        `${owner}(definition, runtime): the first argument must come from ` +
          '`defineCmsDefinition` (`@tanstack/cms-core/definition`).',
      )
    }
    return input as CmsConfig
  }
  if (typeof runtime !== 'object' || runtime === null) {
    throw new TypeError(
      `${owner}(definition, runtime): pass the runtime config (\`auth\`, ` +
        '`storage`, `blockTypes`, …) as the second argument.',
    )
  }
  const {
    admin,
    collections: collectionRuntimes,
    plugins: pluginRuntimes,
    ...rest
  } = runtime as CmsRuntimeConfig & { admin?: unknown }
  const where = `${owner}(definition, runtime)`
  if (admin !== undefined) {
    throw new TypeError(
      `${where}: \`admin\` belongs to the definition; set it in ` +
        '`defineCmsDefinition`, not the runtime config.',
    )
  }
  const plugins = withPluginRuntimes(
    input.config.plugins ?? [],
    pluginRuntimes,
    where,
  )
  const { collections, plugins: withRuntimes } = withCollectionRuntimes(
    input.config.collections,
    plugins,
    collectionRuntimes,
    where,
  )
  return {
    ...rest,
    ...input.config,
    collections,
    ...(input.config.plugins || pluginRuntimes
      ? { plugins: withRuntimes }
      : {}),
  } as CmsConfig
}

/** The definition's plugins, each replaced by its runtime plugin when given. */
function withPluginRuntimes(
  definitions: ReadonlyArray<CmsPluginDefinition>,
  runtimes: unknown,
  where: string,
): Array<CmsPlugin> {
  if (runtimes === undefined) return [...definitions]
  if (!Array.isArray(runtimes)) {
    throw new TypeError(
      `${where}: \`plugins\` must be an array of \`definePlugin\` results.`,
    )
  }
  const byName = new Map<string, CmsPlugin>()
  const runtimeOnly: Array<CmsPlugin> = []
  for (const plugin of runtimes as ReadonlyArray<CmsPlugin>) {
    const name = plugin?.name
    if (byName.has(name) || runtimeOnly.some((p) => p.name === name)) {
      throw new Error(`Plugin "${name}" is registered twice.`)
    }
    const declared = definitions.find((d) => d.name === name)
    if (!declared) {
      // Routing reads only collections and routes, so a plugin without them
      // needs no definition entry.
      if (
        plugin.collections?.length ||
        plugin.routes?.length ||
        plugin.adminRoutes?.length
      ) {
        throw new Error(
          `${where}: plugin "${name}" has collections or routes but is not ` +
            'in the definition; add its definition to ' +
            '`defineCmsDefinition({ plugins })`.',
        )
      }
      runtimeOnly.push(plugin)
      continue
    }
    const own = (p: CmsPluginDefinition) => (p as CmsPlugin).definition ?? p
    if (own(plugin) !== own(declared)) {
      throw new Error(
        `${where}: plugin "${name}" was built from a different definition ` +
          'than the one in `defineCmsDefinition({ plugins })`.',
      )
    }
    byName.set(name, plugin)
  }
  return [...definitions.map((d) => byName.get(d.name) ?? d), ...runtimeOnly]
}

const COLLECTION_RUNTIME_KEYS = ['hooks', 'access', 'storage'] as const

/**
 * Attach the runtime config's `collections` (hooks and access by name) to the
 * definition's and its plugins' collections. Untouched collections and
 * plugins keep their identity.
 */
function withCollectionRuntimes(
  collections: ReadonlyArray<Collection>,
  plugins: Array<CmsPlugin>,
  runtimes: unknown,
  where: string,
): { collections: ReadonlyArray<Collection>; plugins: Array<CmsPlugin> } {
  if (runtimes === undefined) return { collections, plugins }
  if (typeof runtimes !== 'object' || runtimes === null) {
    throw new TypeError(
      `${where}: \`collections\` must map collection names to ` +
        '`{ hooks, access, storage }`.',
    )
  }
  if (Array.isArray(runtimes)) {
    throw new TypeError(
      `${where}: the collections themselves belong to the definition; the ` +
        "runtime config's `collections` maps a collection name to its " +
        'server-bound `{ hooks, access }`, e.g. `collections: { post: { hooks } }`.',
    )
  }
  const pending = new Map(
    Object.entries(runtimes as Record<string, CmsCollectionRuntime>),
  )
  const attach = (collection: Collection): Collection => {
    const extra = pending.get(collection.name)
    if (extra === undefined) return collection
    pending.delete(collection.name)
    return attachCollectionRuntime(collection, extra, where)
  }
  const outCollections = collections.map(attach)
  const outPlugins = plugins.map((plugin) => {
    if (!plugin.collections?.some((c) => pending.has(c.name))) return plugin
    return { ...plugin, collections: plugin.collections.map(attach) }
  })
  const [unknown] = pending.keys()
  if (unknown !== undefined) {
    throw new Error(
      `${where}: \`collections.${unknown}\` is not a collection in the definition.`,
    )
  }
  return { collections: outCollections, plugins: outPlugins }
}

function attachCollectionRuntime(
  collection: Collection,
  extra: CmsCollectionRuntime,
  where: string,
): Collection {
  if (typeof extra !== 'object' || extra === null) {
    throw new TypeError(
      `${where}: \`collections.${collection.name}\` must be ` +
        '`{ hooks, access, storage }`.',
    )
  }
  for (const key of Object.keys(extra)) {
    if (!(COLLECTION_RUNTIME_KEYS as ReadonlyArray<string>).includes(key)) {
      throw new TypeError(
        `${where}: \`collections.${collection.name}.${key}\` belongs to the ` +
          'definition; only `hooks`, `access`, and `storage` can be attached ' +
          'at runtime.',
      )
    }
  }
  const out: Collection = { ...collection }
  if (extra.storage !== undefined) {
    if (collection.storage !== undefined) {
      throw new Error(
        `${where}: \`collections.${collection.name}.storage\` is already ` +
          'set on the collection in the definition.',
      )
    }
    out.storage = extra.storage
  }
  for (const key of ['hooks', 'access'] as const) {
    const add = extra[key] as Record<string, unknown> | undefined
    if (add === undefined) continue
    const base = (collection[key] ?? {}) as Record<string, unknown>
    for (const name of Object.keys(add)) {
      if (add[name] !== undefined && base[name] !== undefined) {
        throw new Error(
          `${where}: \`collections.${collection.name}.${key}.${name}\` is ` +
            'already set on the collection in the definition.',
        )
      }
    }
    Object.assign(out, { [key]: { ...base, ...add } })
  }
  return out
}

/** Normalized admin base path: `''` or `/segment(s)` without a trailing slash. */
export function adminBasePath(): string {
  return normalizeAdminBasePath(getCmsConfig().admin?.basePath)
}

/**
 * `admin.basePath` of the registered CMS (see `Register`), so typed router
 * links resolve to the prefixed routes. Write it as `/segment`.
 */
export type RegisteredAdminBasePath = RegisteredCms extends {
  admin: { basePath: infer B extends string }
}
  ? B
  : ''

/** Prefix an admin route path (`/content`, `/edit/$collection/$id`) with the admin base path. */
export function adminPath<TPath extends string>(
  path: TPath,
): `${RegisteredAdminBasePath}${TPath}` {
  return `${adminBasePath()}${path}` as `${RegisteredAdminBasePath}${TPath}`
}

/** Read the registered config. Throws if `defineCms` has not run yet. */
export function getCmsConfig(): ResolvedCmsConfig {
  const scoped =
    asyncConfigHook?.getStore() ?? syncConfigStack[syncConfigStack.length - 1]
  if (scoped) return scoped

  const resolved = current ?? (globalThis as GlobalWithCms)[GLOBAL_CONFIG_KEY]
  if (!resolved) {
    throw new Error(
      'CMS config not registered. Call defineCms({ collections, blockTypes }) ' +
        'in src/cms.config.ts and import it from your router before using the CMS.',
    )
  }
  current = resolved
  return resolved
}

/**
 * The single demo/dev gate (one mechanism, one precedence): `defineCms({ dev })`
 * when set, else `NODE_ENV` being `development` or `test`. An unset `NODE_ENV`
 * is not demo mode. Both the no-auth local-admin fallback (`isDevAuth`) and
 * `createMockAuth`'s persona switcher gate on this.
 */
export function isDemoMode(): boolean {
  const config = getCmsConfig()
  if (config.dev !== undefined) return config.dev
  const env = typeof process !== 'undefined' ? process.env.NODE_ENV : undefined
  return env === 'development' || env === 'test'
}
