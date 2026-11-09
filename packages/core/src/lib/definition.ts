/**
 * The light CMS definition: the part of an app's CMS that routing and build
 * tooling need, and nothing else.
 *
 * `defineCmsDefinition({ collections, admin, plugins })` lives in its own
 * `cms.definition.ts`, so `vite.config.ts` (and `createRoutes`) can import it
 * without loading auth, storage, AI, ops, or event handlers. The full config
 * extends it with `defineCms(definition, runtime)`.
 *
 * Client- and Node-safe with no dependencies: this module imports types
 * and the dependency-free `./public-prefix.ts` only. `scripts/verify-definitions.ts` loads every `cms.definition.ts` in a
 * plain Node process and fails on React, Start, the UI package root, `.tsx`,
 * and `*.server.*` imports, so keep it that way. The public surface is
 * re-exported from `@tanstack/cms-core/definition` (`src/definition.ts`).
 */
import { normalizePublicPrefix } from './public-prefix.ts'
import type { Collection } from '../schema'
import type { CmsAdminConfig, CmsPluginDefinition } from '../config'

/**
 * Every route the CMS UI can mount, by stable key and surface. The one source
 * of the route keys: `@tanstack/cms-ui-react/virtual-routes` maps each key to
 * its file and path, and its route table must cover exactly these keys.
 *
 * The keys are public API: apps name them in `createRoutes(definition, {
 * admin: ['review'] })` and `{ public: { post: './post.tsx' } }`. Renaming or
 * removing one is a breaking change; adding one mounts a new route in every
 * app that leaves its surface at `true`.
 */
export const CMS_ROUTE_KEYS = {
  public: ['index', 'page', 'post', 'preview', 'sitemap', 'robots', 'notFound'],
  admin: [
    'content',
    'edit',
    'agent',
    'review',
    'settings',
    'media',
    'profile',
    'dashboard',
  ],
  api: ['apiWebMcp', 'apiV1', 'apiMcp', 'apiMedia', 'apiMediaFile'],
} as const

/** A group of CMS routes mounted together: `public`, `admin`, or `api`. */
export type CmsRouteSurface = keyof typeof CMS_ROUTE_KEYS

/** A CMS route, by stable key (`content`, `edit`, `review`, …). */
export type CmsRouteKey = (typeof CMS_ROUTE_KEYS)[CmsRouteSurface][number]

/**
 * The definition part of a CMS config: the content model and what routing
 * needs. Everything else (`auth`, `storage`, `ai`, `ops`, `eventHandlers`,
 * `seed`, …) goes in the runtime config passed to `defineCms(definition,
 * runtime)`.
 */
export interface CmsDefinitionConfig {
  /** Content collections (`[post, author]`); each `name` must be unique. */
  collections: ReadonlyArray<Collection>
  /** Admin mount point and translations. */
  admin?: CmsAdminConfig
  /**
   * Plugin definitions (`definePluginDefinition`): their collections, admin
   * nav, and routes. The runtime config's `plugins` adds their ops and event
   * handlers.
   */
  plugins?: ReadonlyArray<CmsPluginDefinition>
}

/**
 * The first locator segments app routes take under each collection's
 * `publicPrefix`, by collection: `{ page: ['admin', 'api'] }` when `page`
 * mounts at the site root next to `/admin` and `/api`. `createRoutes` finds
 * them; the server rejects locators that start with one.
 */
export type ShadowedLocators = Readonly<Record<string, ReadonlyArray<string>>>

/**
 * Where `createRoutes` leaves `ShadowedLocators` for a server in the same
 * process (the dev server). A build gets them from the `tanstackCms()` Vite
 * plugin, as `__TANSTACK_CMS_SHADOWED_LOCATORS__`.
 * @internal
 */
export const SHADOWED_LOCATORS_KEY = Symbol.for(
  '@tanstack/cms-core/shadowed-locators',
)

/** The keys a definition owns. */
export const DEFINITION_KEYS = ['collections', 'admin', 'plugins'] as const

/** A collection as routing sees it. */
export interface CmsDefinitionCollection {
  name: string
  /**
   * The normalized `publicPrefix` (`''` for the site root, `/docs`), when
   * the collection sets one: `createRoutes` mounts `{publicPrefix}/$` for it.
   */
  publicPrefix?: string
}

/** A route node a plugin contributes, tagged with the plugin's name. */
export interface CmsPluginRoute {
  plugin: string
  /** A `route()` / `physical()` node from `@tanstack/virtual-file-routes`. */
  route: object
}

/**
 * A light CMS definition (see `defineCmsDefinition`). Its accessors are
 * derived from `config` and return the same frozen values on every call.
 */
export interface CmsDefinition<
  TConfig extends CmsDefinitionConfig = CmsDefinitionConfig,
> {
  /** The definition config as written. */
  readonly config: TConfig
  /** The normalized `admin.basePath`: `''` or `/segment(s)` without a trailing slash. */
  adminBasePath: () => string
  /** The app's and its plugins' collections, in declaration order. */
  collections: () => ReadonlyArray<CmsDefinitionCollection>
  /** Plugin route nodes: `routes` keep their paths; `adminRoutes` mount under the admin base path. */
  pluginRoutes: () => {
    routes: ReadonlyArray<CmsPluginRoute>
    adminRoutes: ReadonlyArray<CmsPluginRoute>
  }
  /** Every CMS route key, public then admin then API. */
  routeKeys: () => ReadonlyArray<CmsRouteKey>
}

const definitions = new WeakSet<object>()

/** Whether `value` was built by `defineCmsDefinition`. */
export function isCmsDefinition(value: unknown): value is CmsDefinition {
  return typeof value === 'object' && value !== null && definitions.has(value)
}

/** Normalize an admin base path to `''` or `/segment(s)` without a trailing slash. */
export function normalizeAdminBasePath(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

/**
 * Key `list` by collection name, throwing on a repeated name. The `collections`
 * array is the only place a collection's name is written, so this is where a
 * clash surfaces.
 */
export function collectionsByName(
  list: unknown,
  owner: string,
): Record<string, Collection> {
  if (!Array.isArray(list)) {
    throw new TypeError(
      `${owner}: \`collections\` must be an array of collections, e.g. ` +
        '`collections: [post, author]`. The object form keyed by name was ' +
        'removed; the name comes from each `defineCollection({ name })`. ' +
        'To build a new config from a resolved one (`defineCms({ ...cms })`), ' +
        'pass `collections: Object.values(cms.collections)`.',
    )
  }
  const out: Record<string, Collection> = {}
  for (const collection of list as ReadonlyArray<Collection>) {
    const name = collection?.name
    if (typeof name !== 'string' || !name) {
      throw new TypeError(`${owner}: every collection needs a \`name\`.`)
    }
    if (Object.hasOwn(out, name)) {
      throw new Error(`${owner}: collection "${name}" is defined twice.`)
    }
    out[name] = collection
  }
  return out
}

/**
 * Each collection's normalized `publicPrefix`, by name, throwing when two
 * collections share one: a catch-all route can serve only one collection.
 */
export function publicPrefixes(
  collections: Record<string, Collection>,
  owner: string,
): Record<string, string> {
  const out: Record<string, string> = {}
  const byPrefix = new Map<string, string>()
  for (const [name, collection] of Object.entries(collections)) {
    if (collection.publicPrefix === undefined) continue
    const prefix = normalizePublicPrefix(collection.publicPrefix)
    const other = byPrefix.get(prefix)
    if (other) {
      throw new Error(
        `${owner}: collections "${other}" and "${name}" both have publicPrefix "${prefix || '/'}".`,
      )
    }
    byPrefix.set(prefix, name)
    out[name] = prefix
  }
  return out
}

/**
 * Define the light part of a CMS: collections, the admin mount point, and
 * plugins. Import it from `vite.config.ts` and extend it into the full config
 * with `defineCms(definition, runtime)`.
 *
 * Throws on the same collection and plugin name clashes `defineCms` does.
 *
 * ```ts
 * // src/cms.definition.ts
 * import { defineCmsDefinition } from '@tanstack/cms-core/definition'
 * import { post, author } from './collections'
 *
 * export const definition = defineCmsDefinition({
 *   collections: [post, author],
 *   admin: { basePath: '/admin' },
 * })
 * ```
 */
export function defineCmsDefinition<const TConfig extends CmsDefinitionConfig>(
  config: TConfig,
): CmsDefinition<TConfig> {
  const collections = collectionsByName(
    config.collections,
    'defineCmsDefinition',
  )
  const plugins = new Set<string>()
  const routes: Array<CmsPluginRoute> = []
  const adminRoutes: Array<CmsPluginRoute> = []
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
      if (Object.hasOwn(collections, name)) {
        throw new Error(
          `Plugin "${plugin.name}": collection "${name}" is already defined.`,
        )
      }
      collections[name] = collection
    }
    for (const route of plugin.routes ?? []) {
      routes.push(Object.freeze({ plugin: plugin.name, route }))
    }
    for (const route of plugin.adminRoutes ?? []) {
      adminRoutes.push(Object.freeze({ plugin: plugin.name, route }))
    }
  }

  const basePath = normalizeAdminBasePath(config.admin?.basePath)
  const prefixes = publicPrefixes(collections, 'defineCmsDefinition')
  const collectionList = Object.freeze(
    Object.keys(collections).map((name) =>
      Object.freeze(
        prefixes[name] === undefined
          ? { name }
          : { name, publicPrefix: prefixes[name] },
      ),
    ),
  )
  const pluginRouteNodes = Object.freeze({
    routes: Object.freeze(routes),
    adminRoutes: Object.freeze(adminRoutes),
  })
  const routeKeys: ReadonlyArray<CmsRouteKey> = Object.freeze([
    ...CMS_ROUTE_KEYS.public,
    ...CMS_ROUTE_KEYS.admin,
    ...CMS_ROUTE_KEYS.api,
  ])

  const definition: CmsDefinition<TConfig> = Object.freeze({
    config,
    adminBasePath: () => basePath,
    collections: () => collectionList,
    pluginRoutes: () => pluginRouteNodes,
    routeKeys: () => routeKeys,
  })
  definitions.add(definition)
  return definition
}
