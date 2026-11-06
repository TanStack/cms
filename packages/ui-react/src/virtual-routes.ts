import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { CMS_ROUTE_KEYS } from '@tanstack/cms-core/definition'
import type {
  CmsDefinition,
  CmsRouteKey,
  CmsRouteSurface,
} from '@tanstack/cms-core/definition'
import { rootRoute, index, route } from '@tanstack/virtual-file-routes'
import type {
  VirtualRouteNode,
  VirtualRootRoute,
} from '@tanstack/virtual-file-routes'

/**
 * Every route the CMS UI can mount, by stable key: the names `createRoutes`
 * takes in `public`, `admin`, and `api` (defined in `@tanstack/cms-core/definition`).
 */
export type { CmsRouteKey, CmsRouteSurface }

/** The route keys of one surface, e.g. `CmsSurfaceRouteKey<'admin'>` is `'content' | 'edit' | …`. */
export type CmsSurfaceRouteKey<S extends CmsRouteSurface> =
  (typeof CMS_ROUTE_KEYS)[S][number]

/**
 * What to mount from one surface:
 * - `true` (or leaving the surface out): every route of the surface;
 * - `false`: none of them;
 * - `['review']`: only these keys;
 * - `{ agent: false, edit: './edit.tsx' }`: every route, except that `false`
 *   drops a key and a path replaces its file with yours (relative to the
 *   routes directory, or absolute; it must call `createFileRoute` for the
 *   same path).
 */
export type CmsRouteSurfaceSpec<S extends CmsRouteSurface> =
  | boolean
  | ReadonlyArray<CmsSurfaceRouteKey<S>>
  | { readonly [K in CmsSurfaceRouteKey<S>]?: boolean | string }

/** The second argument of `createRoutes(definition, spec)`. */
export interface CreateRoutesSpec {
  /**
   * Public site routes: `index` (`/`), `page` (`/p/$id`), `post`
   * (`/post/$id`), `preview`, `sitemap`, `robots`, and `notFound` (a
   * catch-all that follows redirects). `page` and `post` are a starter site
   * for collections named `page` and `post`, built from
   * `@tanstack/cms-ui-react/site`.
   */
  public?: CmsRouteSurfaceSpec<'public'>
  /**
   * Admin routes, under the definition's `admin.basePath`: `content`, `edit`
   * (`/edit/$collection/$id`), `agent`, `review`, `settings`.
   */
  admin?: CmsRouteSurfaceSpec<'admin'>
  /**
   * API routes: `apiWebMcp` (`/api/cms`), `apiV1` (`/api/cms/v1/*`),
   * `apiMcp` (`/api/mcp`), `apiMedia` (`/api/media`), `apiMediaFile`
   * (`/api/media/$name`).
   */
  api?: CmsRouteSurfaceSpec<'api'>
  /**
   * The app's own routes (`route()`, `index()`, `physical()` from
   * `@tanstack/virtual-file-routes`; files relative to the routes directory),
   * attached to the root after the CMS and plugin routes.
   */
  custom?: ReadonlyArray<VirtualRouteNode>
  /**
   * Your root route file (relative to the routes directory, or absolute).
   * Defaults to the package's `__root.tsx`.
   */
  rootFile?: string
  /**
   * The app's renderers module (relative to the routes directory, or
   * absolute), e.g. `'../cms.renderers.tsx'`. It exports
   * `renderers = defineRenderers({ … })` from `@tanstack/cms-ui-react`, and
   * the CMS's own routes render blocks with it. A path, not an import, so
   * `vite.config.ts` never loads React; the `tanstackCms()` Vite plugin
   * hands it to the routes.
   */
  renderers?: string
}

/** What `createRoutes` reads from a definition. */
export type CreateRoutesDefinition = Pick<
  CmsDefinition,
  'adminBasePath' | 'pluginRoutes'
>

/** Each route key's file and path; the keys and their surfaces come from core's `CMS_ROUTE_KEYS`. */
const ROUTES: Record<
  CmsRouteKey,
  {
    /** URL path; `null` for the index route. Admin paths get the admin base path. */
    path: string | null
    file: string
  }
> = {
  index: { path: null, file: 'index.tsx' },
  page: { path: '/p/$id', file: 'p.$id.tsx' },
  post: { path: '/post/$id', file: 'post.$id.tsx' },
  preview: {
    path: '/preview/$collection/$id',
    file: 'preview.$collection.$id.tsx',
  },
  sitemap: { path: '/sitemap.xml', file: 'sitemap.xml.ts' },
  robots: { path: '/robots.txt', file: 'robots.txt.ts' },
  notFound: { path: '/$', file: '$.tsx' },
  content: { path: '/content', file: 'content.tsx' },
  edit: { path: '/edit/$collection/$id', file: 'edit.$collection.$id.tsx' },
  agent: { path: '/agent', file: 'agent.tsx' },
  review: { path: '/review', file: 'review.tsx' },
  settings: { path: '/settings', file: 'settings.tsx' },
  apiWebMcp: { path: '/api/cms', file: 'api.cms.ts' },
  apiV1: { path: '/api/cms/v1/$', file: 'api.cms.v1.$.ts' },
  apiMcp: { path: '/api/mcp', file: 'api.mcp.ts' },
  apiMedia: { path: '/api/media', file: 'api.media.ts' },
  apiMediaFile: { path: '/api/media/$name', file: 'api.media.$name.ts' },
}

const SURFACES = ['public', 'admin', 'api'] as const

/** Options of the removed route builder, with where they went. */
const REMOVED_OPTIONS: Record<string, string> = {
  include:
    'set each surface instead: `{ public: false }` (a surface you leave out is mounted)',
  routes:
    'replace or drop a route inside its surface: `{ admin: { agent: "./agent.tsx" } }`',
  adminBasePath:
    'it comes from the definition: `defineCmsDefinition({ admin: { basePath } })`',
  plugins:
    'plugin routes come from the definition: `defineCmsDefinition({ plugins })`',
  children: 'it is called `custom` now',
  routesDirectory:
    'pass it to the `tanstackCms({ routesDirectory })` Vite plugin',
  generatedDirectory:
    'pass it to the `tanstackCms({ generatedDirectory })` Vite plugin',
}

const SPEC_KEYS = new Set<string>([
  ...SURFACES,
  'custom',
  'rootFile',
  'renderers',
])

/** Build infra `tanstackCms()` sets for `createRoutes` (see `vite.ts`). */
export interface CmsRouteBuildOptions {
  /** The app's routes directory (default `<cwd>/src/routes`). */
  routesDirectory?: string
  /** Where prefixed route copies are written (default: inside this package). */
  generatedDirectory?: string
}

interface RouteBuildSlot {
  options: CmsRouteBuildOptions
  /** Set by `tanstackCms()`; unset when `createRoutes` ran first with defaults. */
  fromPlugin: boolean
  /** Whether `createRoutes` has read these options. */
  read?: boolean
  /** The absolute path of the last `createRoutes` call's renderers module. */
  renderers?: string
}

/**
 * Shared with `tanstackCms()` through `globalThis`, so the published `vite`
 * and `virtual-routes` entries agree even when bundled apart.
 */
const ROUTE_BUILD_KEY = Symbol.for('@tanstack/cms-ui-react/route-build')

function readRouteBuildOptions(): CmsRouteBuildOptions {
  const g = globalThis as { [ROUTE_BUILD_KEY]?: RouteBuildSlot }
  const slot = (g[ROUTE_BUILD_KEY] ??= { options: {}, fromPlugin: false })
  slot.read = true
  return slot.options
}

/**
 * Record `tanstackCms()`'s build options for the `createRoutes` calls that
 * follow. Throws when `createRoutes` already ran without them, since its
 * routes would point at the default directories.
 */
export function setRouteBuildOptions(options: CmsRouteBuildOptions): void {
  const g = globalThis as { [ROUTE_BUILD_KEY]?: RouteBuildSlot }
  const prev = g[ROUTE_BUILD_KEY]
  const custom =
    options.routesDirectory !== undefined ||
    options.generatedDirectory !== undefined
  if (custom && prev?.read && !prev.fromPlugin) {
    throw new Error(
      'tanstackCms({ routesDirectory, generatedDirectory }) must run before ' +
        'createRoutes(): list tanstackCms() before tanstackStart() in ' +
        '`plugins`, and call createRoutes() inside tanstackStart({ router }).',
    )
  }
  g[ROUTE_BUILD_KEY] = {
    options: {
      routesDirectory: options.routesDirectory,
      generatedDirectory: options.generatedDirectory,
    },
    fromPlugin: true,
    renderers: prev?.renderers,
  }
}

/**
 * The renderers module the last `createRoutes` call named, for the
 * `tanstackCms()` plugin. Internal.
 */
export function rendererModule(): string | undefined {
  const g = globalThis as { [ROUTE_BUILD_KEY]?: RouteBuildSlot }
  return g[ROUTE_BUILD_KEY]?.renderers
}

function setRendererModule(file: string | undefined): void {
  const g = globalThis as { [ROUTE_BUILD_KEY]?: RouteBuildSlot }
  const slot = (g[ROUTE_BUILD_KEY] ??= { options: {}, fromPlugin: false })
  slot.renderers = file
}

// Not `new URL(…, import.meta.url)`: a DOM test environment replaces `URL`.
const UI_ROUTES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'routes',
)

const toPosix = (p: string) => p.split(path.sep).join('/')

/**
 * Copy a package route file to `outDir`, pointing `createFileRoute` at
 * `urlPath` and its relative imports back at the package. The router
 * generator rewrites the path literal of every route file it processes, so
 * the package's own files cannot be mounted at a different path in place.
 */
function writePrefixedRouteFile(
  sourceFile: string,
  urlPath: string,
  outDir: string,
): string {
  const sourceDir = path.dirname(sourceFile)
  const absolute = (spec: string) => toPosix(path.resolve(sourceDir, spec))
  const content = readFileSync(sourceFile, 'utf8')
    .replace(
      /createFileRoute\((['"])[^'"]*\1\)/,
      `createFileRoute('${urlPath}')`,
    )
    .replace(
      /(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])(\.\.?\/[^'"]+)\2/g,
      (_m, lead: string, q: string, spec: string) =>
        `${lead}${q}${absolute(spec)}${q}`,
    )
  mkdirSync(outDir, { recursive: true })
  const outFile = path.join(outDir, path.basename(sourceFile))
  // The source is type-checked unprefixed; its literal admin paths would not
  // match the prefixed route tree.
  const header = `// Generated by @tanstack/cms-ui-react createRoutes() from ${path.basename(sourceFile)} — do not edit.\n// @ts-nocheck\n`
  const next = header + content
  if (!existsSync(outFile) || readFileSync(outFile, 'utf8') !== next) {
    writeFileSync(outFile, next)
  }
  return outFile
}

function show(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value)
}

function surfaceOf(key: string): CmsRouteSurface | undefined {
  return SURFACES.find((s) =>
    (CMS_ROUTE_KEYS[s] as ReadonlyArray<string>).includes(key),
  )
}

function checkKey(surface: CmsRouteSurface, key: string): void {
  if ((CMS_ROUTE_KEYS[surface] as ReadonlyArray<string>).includes(key)) return
  const other = surfaceOf(key)
  throw new Error(
    other
      ? `createRoutes: "${key}" is ${other === 'public' ? 'a' : 'an'} ${other} route; set it under \`${other}\`, not \`${surface}\`.`
      : `createRoutes: "${key}" is not a route key. \`${surface}\` takes: ${CMS_ROUTE_KEYS[surface].join(', ')}.`,
  )
}

/** One surface's spec as a key → `false` | `true` | replacement file map. */
function resolveSurface(
  surface: CmsRouteSurface,
  value: unknown,
): Map<CmsRouteKey, string | boolean> {
  const keys = CMS_ROUTE_KEYS[surface] as ReadonlyArray<CmsRouteKey>
  const out = new Map<CmsRouteKey, string | boolean>()
  if (value === undefined || value === true) {
    for (const key of keys) out.set(key, true)
    return out
  }
  if (value === false) return out
  if (Array.isArray(value)) {
    for (const key of value as ReadonlyArray<unknown>) {
      if (typeof key !== 'string') {
        throw new TypeError(
          `createRoutes: \`${surface}\` lists route keys; got ${show(key)}.`,
        )
      }
      checkKey(surface, key)
    }
    for (const key of keys) if (value.includes(key)) out.set(key, true)
    return out
  }
  if (typeof value === 'object' && value !== null) {
    const entries = value as Record<string, unknown>
    for (const [key, v] of Object.entries(entries)) {
      checkKey(surface, key)
      if (typeof v !== 'boolean' && (typeof v !== 'string' || !v)) {
        throw new TypeError(
          `createRoutes: \`${surface}.${key}\` must be true, false, or a route file path; got ${show(v)}.`,
        )
      }
    }
    for (const key of keys) {
      const v = entries[key] ?? true
      if (v !== false) out.set(key, v as string | true)
    }
    return out
  }
  throw new TypeError(
    `createRoutes: \`${surface}\` must be true, false, an array of route keys, or an object of per-key overrides; got ${show(value)}.`,
  )
}

function checkSpec(spec: unknown): asserts spec is CreateRoutesSpec {
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) {
    throw new TypeError(
      `createRoutes(definition, spec): \`spec\` must be an object; got ${show(spec)}.`,
    )
  }
  for (const key of Object.keys(spec)) {
    if (SPEC_KEYS.has(key)) continue
    const moved = REMOVED_OPTIONS[key]
    throw new Error(
      moved
        ? `createRoutes: \`${key}\` is no longer an option; ${moved}. \`pnpm codemod create-routes\` migrates it.`
        : `createRoutes: unknown option \`${key}\`. Options: ${[...SPEC_KEYS].join(', ')}.`,
    )
  }
}

function checkDefinition(
  definition: unknown,
): asserts definition is CreateRoutesDefinition {
  const d = definition as Partial<CreateRoutesDefinition> | null | undefined
  if (
    typeof d?.adminBasePath !== 'function' ||
    typeof d.pluginRoutes !== 'function'
  ) {
    throw new TypeError(
      'createRoutes(definition, spec): pass the `defineCmsDefinition` result ' +
        'from `src/cms.definition.ts` (`@tanstack/cms-core/definition`), not ' +
        'the full `defineCms` config.',
    )
  }
}

/**
 * A CMS route `createRoutes` mounts, before it becomes a virtual route node.
 * Collection-aware public mounts (catch-alls per collection) and the check
 * that they don't shadow `custom` routes slot in at this level.
 */
interface CmsRouteMount {
  key: CmsRouteKey
  surface: CmsRouteSurface
  /** Full URL path, admin base path included; `null` for the index route. */
  path: string | null
  /** The package's route file, or the app's replacement. */
  source: { package: string } | { app: string }
}

function cmsRouteMounts(
  spec: CreateRoutesSpec,
  adminBase: string,
): Array<CmsRouteMount> {
  const mounts: Array<CmsRouteMount> = []
  for (const surface of SURFACES) {
    for (const [key, value] of resolveSurface(surface, spec[surface])) {
      const def = ROUTES[key]
      mounts.push({
        key,
        surface,
        path:
          surface === 'admin' && def.path
            ? `${adminBase}${def.path}`
            : def.path,
        source:
          typeof value === 'string' ? { app: value } : { package: def.file },
      })
    }
  }
  return mounts
}

/**
 * Generates a TanStack Router `virtualRouteConfig` for the TanStack CMS
 * React UI (`@tanstack/cms-ui-react`) from the app's light definition.
 *
 * Everything derivable comes from the definition: the admin routes mount
 * under its `admin.basePath`, and its plugins' `routes` and `adminRoutes`
 * are attached (`adminRoutes` under the admin base path too). The spec only
 * says what to mount: per surface, `true` (the default), `false`, a list of
 * route keys, or per-key drops and replacements; plus the app's own
 * `custom` routes, an optional `rootFile`, and the path of the app's
 * `renderers` module. `createRoutes(definition)`
 * mounts everything.
 *
 * TanStack Router rewrites each route file's path literal, so admin routes
 * under a base path (and package-shipped plugin admin routes) are mounted
 * from generated copies. Set their location, and the app's routes
 * directory, on the `tanstackCms()` Vite plugin.
 *
 * @example
 * ```ts
 * // vite.config.ts
 * import { defineConfig } from 'vite'
 * import { tanstackStart } from '@tanstack/react-start/plugin/vite'
 * import { route } from '@tanstack/virtual-file-routes'
 * import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
 * import { tanstackCms } from '@tanstack/cms-ui-react/vite'
 * import { definition } from './src/cms.definition'
 *
 * export default defineConfig({
 *   plugins: [
 *     tanstackCms(),
 *     tanstackStart({
 *       router: {
 *         virtualRouteConfig: createRoutes(definition, {
 *           public: false,
 *           admin: { agent: './agent.tsx' },
 *           custom: [route('/', './home.tsx')],
 *         }),
 *       },
 *     }),
 *   ],
 * })
 * ```
 */
export function createRoutes(
  definition: CreateRoutesDefinition,
  spec: CreateRoutesSpec = {},
): VirtualRootRoute {
  checkDefinition(definition)
  checkSpec(spec)
  const build = readRouteBuildOptions()
  const routesDir = path.resolve(
    build.routesDirectory ?? path.resolve(process.cwd(), 'src/routes'),
  )
  const adminBase = definition.adminBasePath()
  const hash = createHash('sha1')
    .update(`${routesDir}\0${adminBase}`)
    .digest('hex')
    .slice(0, 12)
  const defaultGeneratedDir = () => {
    // Generated inside this UI package (not the app root): the copies keep
    // the same relative `node_modules` resolution as the originals, so their
    // bare imports (e.g. `@tanstack/cms-api/start`, a transitive dep of this
    // package but not necessarily of the app) still resolve. Falls back to the
    // OS temp dir when the install is read-only (pnpm's content-addressed
    // store, CI caches).
    const pkgDir = path.join(
      path.resolve(UI_ROUTES_DIR, '../..'),
      '.generated',
      hash,
    )
    try {
      mkdirSync(pkgDir, { recursive: true })
      return pkgDir
    } catch {
      return path.join(os.tmpdir(), 'tanstack-cms-ui-react', '.generated', hash)
    }
  }
  const generatedDir = path.resolve(
    build.generatedDirectory ?? defaultGeneratedDir(),
  )

  // Source checkouts ship `.ts`/`.tsx` routes; the published build ships `.js`.
  const packageFile = (fileName: string) => {
    const file = path.join(UI_ROUTES_DIR, fileName)
    return existsSync(file) ? file : file.replace(/\.tsx?$/, '.js')
  }
  const rel = (file: string) => path.relative(routesDir, file)
  const userFile = (file: string) => (path.isAbsolute(file) ? rel(file) : file)

  const root = spec.rootFile
    ? userFile(spec.rootFile)
    : rel(packageFile('__root.tsx'))

  if (spec.renderers !== undefined) {
    if (typeof spec.renderers !== 'string' || !spec.renderers) {
      throw new TypeError(
        `createRoutes: \`renderers\` is the path of your renderers module; got ${show(spec.renderers)}.`,
      )
    }
    const file = path.resolve(routesDir, spec.renderers)
    if (!existsSync(file)) {
      throw new Error(
        `createRoutes: renderers module not found: ${file} (\`renderers\` is relative to the routes directory, ${routesDir}).`,
      )
    }
    setRendererModule(file)
  } else setRendererModule(undefined)

  const cmsChildren = cmsRouteMounts(spec, adminBase).map(
    ({ surface, path: urlPath, source }) => {
      let file: string
      if ('app' in source) file = userFile(source.app)
      else if (surface === 'admin' && adminBase && urlPath) {
        file = rel(
          writePrefixedRouteFile(
            packageFile(source.package),
            urlPath,
            generatedDir,
          ),
        )
      } else file = rel(packageFile(source.package))
      return urlPath === null ? index(file) : route(urlPath, file)
    },
  )

  const underAdmin = (
    node: VirtualRouteNode,
    outDir: string,
  ): VirtualRouteNode => {
    if (!adminBase) return node
    if (node.type === 'physical') {
      return { ...node, pathPrefix: `${adminBase}${node.pathPrefix}` }
    }
    if (node.type !== 'route') return route(adminBase, [node])
    const urlPath = `${adminBase}${node.path}`
    if (!node.file) return { ...node, path: urlPath }
    const absolute = path.resolve(routesDir, node.file)
    // The generator rewrites the path literal in place, which must not
    // happen to files shipped inside a package.
    const file = rel(absolute).startsWith('..')
      ? rel(writePrefixedRouteFile(absolute, urlPath, outDir))
      : node.file
    return { ...node, path: urlPath, file }
  }

  const plugins = definition.pluginRoutes()
  const pluginChildren = [
    ...plugins.routes.map(({ route: node }) => node as VirtualRouteNode),
    ...plugins.adminRoutes.map(({ plugin, route: node }) =>
      underAdmin(
        node as VirtualRouteNode,
        path.join(generatedDir, 'plugins', plugin.replace(/[^\w.-]/g, '_')),
      ),
    ),
  ]

  return rootRoute(root, [
    ...cmsChildren,
    ...pluginChildren,
    ...(spec.custom ?? []),
  ])
}
