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
   * If not provided, core's default `__root.tsx` is used.
   */
  rootFile?: string
  /**
   * Additional child routes (e.g. app-specific pages or physical subtrees) to attach to the root route.
   */
  children?: Array<VirtualRouteNode>
}

const CORE_ROUTES_DIR = fileURLToPath(new URL('./routes', import.meta.url))

/**
 * Generates a TanStack Router `virtualRouteConfig` for TanStack CMS.
 *
 * This allows consuming applications to mount all CMS public, admin, and API
 * routes via `virtualRouteConfig` without overriding `routesDirectory`. Consuming
 * apps can freely mix in custom routes or physical subtrees via the `children` option.
 *
 * @example
 * ```ts
 * // vite.config.ts
 * import { defineConfig } from 'vite'
 * import { tanstackStart } from '@tanstack/react-start/plugin/vite'
 * import { cmsVirtualRoutes } from '@tanstack/cms-core/virtual-routes'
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
    return path.relative(routesDir, path.join(CORE_ROUTES_DIR, fileName))
  }

  const defaultRoot = toRel('__root.tsx')
  const root = options.rootFile
    ? path.isAbsolute(options.rootFile)
      ? path.relative(routesDir, options.rootFile)
      : options.rootFile
    : defaultRoot

  const coreChildren: Array<VirtualRouteNode> = [
    index(toRel('index.tsx')),
    route('/p/$id', toRel('p.$id.tsx')),
    route('/post/$id', toRel('post.$id.tsx')),
    route('/content', toRel('content.tsx')),
    route('/edit/$collection/$id', toRel('edit.$collection.$id.tsx')),
    route('/agent', toRel('agent.tsx')),
    route('/review', toRel('review.tsx')),
    route('/api/cms', toRel('api.cms.ts')),
    route('/api/mcp', toRel('api.mcp.ts')),
    route('/api/media/$name', toRel('api.media.$name.ts')),
  ]

  const allChildren = options.children
    ? [...coreChildren, ...options.children]
    : coreChildren

  return rootRoute(root, allChildren)
}
