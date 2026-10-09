import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { rootRoute, index, route } from '@tanstack/virtual-file-routes'
import type {
  VirtualRouteNode,
  VirtualRootRoute,
} from '@tanstack/virtual-file-routes'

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
    /** Public site routes: `/`, `/p/$id`, `/post/$id`. Default true. */
    public?: boolean
    /** Admin routes: `/content`, `/edit/$collection/$id`, `/agent`, `/review`. Default true. */
    admin?: boolean
    /** API routes: `/api/cms`, `/api/mcp`, `/api/media/$name`. Default true. */
    api?: boolean
  }
  /**
   * Additional child routes (e.g. app-specific pages or physical subtrees) to attach to the root route.
   */
  children?: Array<VirtualRouteNode>
}

const UI_ROUTES_DIR = fileURLToPath(new URL('./routes', import.meta.url))

/**
 * Generates a TanStack Router `virtualRouteConfig` for the TanStack CMS
 * React UI (`@tanstack/cms-ui-react`).
 *
 * This allows consuming applications to mount CMS public, admin, and API
 * routes via `virtualRouteConfig` without overriding `routesDirectory`. Use
 * `include` to compose: `{ public: true }` for a site without admin,
 * `{ api: true }` alongside a separately mounted API handler, etc.
 * Consuming apps can freely mix in custom routes or physical subtrees via
 * the `children` option.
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
 *         virtualRouteConfig: cmsVirtualRoutes(),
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

  const toRel = (fileName: string) => {
    return path.relative(routesDir, path.join(UI_ROUTES_DIR, fileName))
  }

  const defaultRoot = toRel('__root.tsx')
  const root = options.rootFile
    ? path.isAbsolute(options.rootFile)
      ? path.relative(routesDir, options.rootFile)
      : options.rootFile
    : defaultRoot

  const include = options.include ?? {}
  const withPublic = include.public ?? true
  const withAdmin = include.admin ?? true
  const withApi = include.api ?? true

  const uiChildren: Array<VirtualRouteNode> = [
    ...(withPublic
      ? [
          index(toRel('index.tsx')),
          route('/p/$id', toRel('p.$id.tsx')),
          route('/post/$id', toRel('post.$id.tsx')),
        ]
      : []),
    ...(withAdmin
      ? [
          route('/content', toRel('content.tsx')),
          route('/edit/$collection/$id', toRel('edit.$collection.$id.tsx')),
          route('/agent', toRel('agent.tsx')),
          route('/review', toRel('review.tsx')),
        ]
      : []),
    ...(withApi
      ? [
          route('/api/cms', toRel('api.cms.ts')),
          route('/api/mcp', toRel('api.mcp.ts')),
          route('/api/media/$name', toRel('api.media.$name.ts')),
          route('/api/ops/$name', toRel('api.ops.$name.ts')),
        ]
      : []),
  ]

  const allChildren = options.children
    ? [...uiChildren, ...options.children]
    : uiChildren

  return rootRoute(root, allChildren)
}
