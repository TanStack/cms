/**
 * `tanstackCms()` — Vite plugin for apps consuming the published CMS packages
 * via `@tanstack/cms-ui-dom` (Svelte or any Vite-based framework). Keeps CMS
 * packages out of Vite's SSR externals and dependency pre-bundling.
 *
 * ```ts
 * // vite.config.ts
 * import { tanstackCms } from '@tanstack/cms-ui-dom/vite'
 * export default defineConfig({ plugins: [tanstackCms()] })
 * ```
 */

const CMS_PACKAGES = [
  '@tanstack/cms-core',
  '@tanstack/cms-api',
  '@tanstack/cms-ui-dom',
  '@tanstack/cms-client',
]

/** Bundled into SSR alongside the CMS (ESM-only, resolved via the CMS packages). */
const SSR_BUNDLED: Array<string | RegExp> = [/^@tanstack\/ai(-[a-z]+)?$/]

/** Structural subset of Vite's `Plugin`, so this file needs no `vite` import. */
export interface CmsVitePlugin {
  name: string
  enforce: 'pre'
  config: () => {
    ssr: { noExternal: Array<string | RegExp> }
    optimizeDeps: { exclude: Array<string> }
  }
}

export function tanstackCms(
  options: { packages?: Array<string> } = {},
): CmsVitePlugin {
  const packages = [...CMS_PACKAGES, ...(options.packages ?? [])]
  return {
    name: 'tanstack-cms',
    enforce: 'pre',
    config: () => ({
      ssr: { noExternal: [...packages, ...SSR_BUNDLED] },
      optimizeDeps: { exclude: packages },
    }),
  }
}
