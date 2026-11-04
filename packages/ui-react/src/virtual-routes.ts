import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { rootRoute, index, route } from '@tanstack/virtual-file-routes'
import type {
  VirtualRouteNode,
  VirtualRootRoute,
} from '@tanstack/virtual-file-routes'

/** Every route the CMS UI can mount, by stable key. */
export type CmsRouteKey =
  | 'index'
  | 'page'
  | 'post'
  | 'preview'
  | 'sitemap'
  | 'robots'
  | 'notFound'
  | 'content'
  | 'edit'
  | 'agent'
  | 'review'
  | 'settings'
  | 'apiWebMcp'
  | 'apiV1'
  | 'apiMcp'
  | 'apiMedia'
  | 'apiMediaFile'

type RouteGroup = 'public' | 'admin' | 'api'

const ROUTES: ReadonlyArray<{
  key: CmsRouteKey
  group: RouteGroup
  /** URL path; `null` for the index route. Admin paths get `adminBasePath`. */
  path: string | null
  file: string
}> = [
  { key: 'index', group: 'public', path: null, file: 'index.tsx' },
  { key: 'page', group: 'public', path: '/p/$id', file: 'p.$id.tsx' },
  { key: 'post', group: 'public', path: '/post/$id', file: 'post.$id.tsx' },
  {
    key: 'preview',
    group: 'public',
    path: '/preview/$collection/$id',
    file: 'preview.$collection.$id.tsx',
  },
  {
    key: 'sitemap',
    group: 'public',
    path: '/sitemap.xml',
    file: 'sitemap.xml.ts',
  },
  {
    key: 'robots',
    group: 'public',
    path: '/robots.txt',
    file: 'robots.txt.ts',
  },
  { key: 'notFound', group: 'public', path: '/$', file: '$.tsx' },
  { key: 'content', group: 'admin', path: '/content', file: 'content.tsx' },
  {
    key: 'edit',
    group: 'admin',
    path: '/edit/$collection/$id',
    file: 'edit.$collection.$id.tsx',
  },
  { key: 'agent', group: 'admin', path: '/agent', file: 'agent.tsx' },
  { key: 'review', group: 'admin', path: '/review', file: 'review.tsx' },
  { key: 'settings', group: 'admin', path: '/settings', file: 'settings.tsx' },
  { key: 'apiWebMcp', group: 'api', path: '/api/cms', file: 'api.cms.ts' },
  {
    key: 'apiV1',
    group: 'api',
    path: '/api/cms/v1/$',
    file: 'api.cms.v1.$.ts',
  },
  { key: 'apiMcp', group: 'api', path: '/api/mcp', file: 'api.mcp.ts' },
  { key: 'apiMedia', group: 'api', path: '/api/media', file: 'api.media.ts' },
  {
    key: 'apiMediaFile',
    group: 'api',
    path: '/api/media/$name',
    file: 'api.media.$name.ts',
  },
]

export interface CmsVirtualRoutesOptions {
  /**
   * Path to the target project's routes directory (defaults to `<cwd>/src/routes`).
   * Used to calculate relative paths for the virtual route generator.
   */
  routesDirectory?: string
  /**
   * Optional custom root route file path (relative to `routesDirectory` or absolute).
   * If not provided, the UI package's default `__root.tsx` is used.
   */
  rootFile?: string
  /**
   * Which route groups to include. Compose your server: a bare API server
   * mounts `createCmsApiHandler()` from `@tanstack/cms-api` and includes
   * nothing here; API + admin includes `{ api: true, admin: true }`.
   * Defaults to all three.
   */
  include?: {
    /**
     * Public site routes: `/`, `/p/$id`, `/post/$id`, `/sitemap.xml`,
     * `/robots.txt`, and a catch-all that follows redirects. `/p/$id` and
     * `/post/$id` are a starter site for collections named `page` and `post`,
     * built from `@tanstack/cms-ui-react/site`; replace them via `routes`.
     * Default true.
     */
    public?: boolean
    /** Admin routes: `/content`, `/edit/$collection/$id`, `/agent`, `/review`, `/settings`. Default true. */
    admin?: boolean
    /**
     * API routes: `/api/cms/v1/*` (versioned HTTP API), `/api/cms` (WebMCP),
     * `/api/mcp`, `/api/media`. Default true.
     */
    api?: boolean
  }
  /**
   * Mount the admin routes under this prefix (e.g. `/admin` gives
   * `/admin/content`, `/admin/edit/…`). Set the same value as
   * `defineCms({ admin: { basePath } })` so admin links resolve. The prefixed
   * route files are generated into `generatedDirectory`.
   */
  adminBasePath?: string
  /**
   * Where prefixed admin route files are written. Defaults to a per-app
   * directory inside this package, so the copies resolve the same
   * dependencies as the originals.
   */
  generatedDirectory?: string
  /**
   * Replace a CMS route with your own file (relative to `routesDirectory` or
   * absolute), or `false` to leave it out. E.g. `{ index: './home.tsx',
   * notFound: false }`. Your file must call `createFileRoute` for the same path.
   */
  routes?: Partial<Record<CmsRouteKey, string | false>>
  /**
   * Additional child routes (e.g. app-specific pages or physical subtrees) to attach to the root route.
   */
  children?: Array<VirtualRouteNode>
  /**
   * Plugins whose `routes` and `adminRoutes` (built with `route()` /
   * `physical()`) are attached after the CMS routes; `adminRoutes` are
   * prefixed with `adminBasePath`. Only those two fields are read, so pass
   * the same plugin objects you give `defineCms({ plugins })`.
   */
  plugins?: ReadonlyArray<{
    name: string
    routes?: ReadonlyArray<VirtualRouteNode>
    adminRoutes?: ReadonlyArray<VirtualRouteNode>
  }>
}

const UI_ROUTES_DIR = fileURLToPath(new URL('./routes', import.meta.url))

const toPosix = (p: string) => p.split(path.sep).join('/')

/**
 * Walk up from `start` to the nearest directory that holds a `package.json`
 * — the consuming app's root. Generated route files live there (under
 * `node_modules/.cache`) rather than inside the installed UI package, so a
 * read-only package install (pnpm's content-addressed store, CI caches)
 * never has to be written to.
 */
function findAppRoot(start: string): string {
  let dir = start
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return start
    dir = parent
  }
}

function normalizeBase(base: string | undefined): string {
  const trimmed = (base ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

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
  const header = `// Generated by @tanstack/cms-ui-react cmsVirtualRoutes() from ${path.basename(sourceFile)} — do not edit.\n// @ts-nocheck\n`
  const next = header + content
  if (!existsSync(outFile) || readFileSync(outFile, 'utf8') !== next) {
    writeFileSync(outFile, next)
  }
  return outFile
}

/**
 * Generates a TanStack Router `virtualRouteConfig` for the TanStack CMS
 * React UI (`@tanstack/cms-ui-react`).
 *
 * This allows consuming applications to mount CMS public, admin, and API
 * routes via `virtualRouteConfig` without overriding `routesDirectory`. Use
 * `include` to compose: `{ public: true }` for a site without admin,
 * `{ api: true }` alongside a separately mounted API handler, etc. Use
 * `routes` to replace or drop individual routes and `adminBasePath` to move
 * the admin under a prefix. Consuming apps can freely mix in custom routes or
 * physical subtrees via the `children` option.
 *
 * @example
 * ```ts
 * // vite.config.ts
 * import { defineConfig } from 'vite'
 * import { tanstackStart } from '@tanstack/react-start/plugin/vite'
 * import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
 *
 * export default defineConfig({
 *   plugins: [
 *     tanstackStart({
 *       router: {
 *         virtualRouteConfig: cmsVirtualRoutes({ adminBasePath: '/admin' }),
 *       },
 *     }),
 *   ],
 * })
 * ```
 */
export function cmsVirtualRoutes(
  options: CmsVirtualRoutesOptions = {},
): VirtualRootRoute {
  const routesDir = path.resolve(
    options.routesDirectory ?? path.resolve(process.cwd(), 'src/routes'),
  )
  const adminBase = normalizeBase(options.adminBasePath)
  const hash = createHash('sha1')
    .update(`${routesDir}\0${adminBase}`)
    .digest('hex')
    .slice(0, 12)
  const defaultGeneratedDir = () => {
    // Under the app root, not the installed package: `node_modules/.cache` is
    // the conventional (gitignored, writable) build-cache location, so the
    // generated copies sit beside the app that mounts them.
    const cacheDir = path.join(
      findAppRoot(routesDir),
      'node_modules',
      '.cache',
      'tanstack-cms-ui-react',
      hash,
    )
    try {
      mkdirSync(cacheDir, { recursive: true })
      return cacheDir
    } catch {
      return path.join(os.tmpdir(), 'tanstack-cms-ui-react', '.generated', hash)
    }
  }
  const generatedDir = path.resolve(
    options.generatedDirectory ?? defaultGeneratedDir(),
  )

  // Source checkouts ship `.ts`/`.tsx` routes; the published build ships `.js`.
  const packageFile = (fileName: string) => {
    const file = path.join(UI_ROUTES_DIR, fileName)
    return existsSync(file) ? file : file.replace(/\.tsx?$/, '.js')
  }
  const rel = (file: string) => path.relative(routesDir, file)
  const userFile = (file: string) => (path.isAbsolute(file) ? rel(file) : file)

  const root = options.rootFile
    ? userFile(options.rootFile)
    : rel(packageFile('__root.tsx'))

  const include = options.include ?? {}
  const enabled: Record<RouteGroup, boolean> = {
    public: include.public ?? true,
    admin: include.admin ?? true,
    api: include.api ?? true,
  }

  const uiChildren: Array<VirtualRouteNode> = []
  for (const def of ROUTES) {
    if (!enabled[def.group]) continue
    const override = options.routes?.[def.key]
    if (override === false) continue
    const urlPath =
      def.group === 'admin' && def.path ? `${adminBase}${def.path}` : def.path
    let file: string
    if (override) file = userFile(override)
    else if (def.group === 'admin' && adminBase && urlPath) {
      file = rel(
        writePrefixedRouteFile(packageFile(def.file), urlPath, generatedDir),
      )
    } else file = rel(packageFile(def.file))
    uiChildren.push(urlPath === null ? index(file) : route(urlPath, file))
  }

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

  const pluginChildren = (options.plugins ?? []).flatMap((p) => [
    ...(p.routes ?? []),
    ...(p.adminRoutes ?? []).map((n) =>
      underAdmin(
        n,
        path.join(generatedDir, 'plugins', p.name.replace(/[^\w.-]/g, '_')),
      ),
    ),
  ])
  const allChildren = [
    ...uiChildren,
    ...pluginChildren,
    ...(options.children ?? []),
  ]

  return rootRoute(root, allChildren)
}
