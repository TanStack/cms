/**
 * `tanstackCms()` — Vite plugin for apps consuming the published CMS
 * packages. The packages ship TanStack Start server functions and route
 * files, which the app's Start compiler must transform, so they are kept
 * out of Vite's SSR externals and dependency pre-bundling.
 *
 * ```ts
 * // vite.config.ts
 * import { tanstackCms } from '@tanstack/cms-ui-react/vite'
 * export default defineConfig({ plugins: [tanstackCms(), tanstackStart({ … })] })
 * ```
 */

const CMS_PACKAGES = [
  '@tanstack/cms-core',
  '@tanstack/cms-api',
  '@tanstack/cms-ui-react',
  '@tanstack/cms-client',
]

/** Bundled into SSR alongside the CMS (ESM-only, resolved via the CMS packages). */
const SSR_BUNDLED: Array<string | RegExp> = [/^@tanstack\/ai(-[a-z]+)?$/]

/*
 * `@tanstack/react-store` (used here, by `@tanstack/react-form` and by
 * `@tanstack/search-ui-react`) imports the CommonJS `use-sync-external-store`
 * shim. A production SSR build resolves bare imports from the app root, so
 * under pnpm, where the app doesn't depend on react-store, Vite inlines it
 * with the shim while React stays external. The shim's `require('react')` then
 * survives as a runtime `createRequire` call that Nitro can't bundle, and it
 * loads a second React next to the one Nitro bundles: every server-rendered
 * page fails with "Invalid hook call". In SSR the shim's entry points resolve
 * to these ESM equivalents, which `import` React like any other module.
 */
const SHIM = /^use-sync-external-store(\/shim)?(\/index)?(\.js)?$/
const WITH_SELECTOR = /^use-sync-external-store(\/shim)?\/with-selector(\.js)?$/
const SHIM_ID = '\0tanstack-cms:use-sync-external-store'
const WITH_SELECTOR_ID = '\0tanstack-cms:use-sync-external-store/with-selector'

const SHIM_SOURCE = `import { useSyncExternalStore } from 'react'
export { useSyncExternalStore }
export default { useSyncExternalStore }
`

// React's use-sync-external-store/with-selector (MIT, Meta Platforms, Inc.)
// as ESM, on React's built-in useSyncExternalStore.
const WITH_SELECTOR_SOURCE = `import { useDebugValue, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
export function useSyncExternalStoreWithSelector(subscribe, getSnapshot, getServerSnapshot, selector, isEqual) {
  const instRef = useRef(null)
  let inst
  if (instRef.current === null) {
    inst = { hasValue: false, value: null }
    instRef.current = inst
  } else inst = instRef.current
  const [getSelection, getServerSelection] = useMemo(() => {
    let hasMemo = false
    let memoizedSnapshot
    let memoizedSelection
    const memoizedSelector = (nextSnapshot) => {
      if (!hasMemo) {
        hasMemo = true
        memoizedSnapshot = nextSnapshot
        const nextSelection = selector(nextSnapshot)
        if (isEqual !== undefined && inst.hasValue) {
          const currentSelection = inst.value
          if (isEqual(currentSelection, nextSelection)) return (memoizedSelection = currentSelection)
        }
        return (memoizedSelection = nextSelection)
      }
      const currentSelection = memoizedSelection
      if (Object.is(memoizedSnapshot, nextSnapshot)) return currentSelection
      const nextSelection = selector(nextSnapshot)
      if (isEqual !== undefined && isEqual(currentSelection, nextSelection)) {
        memoizedSnapshot = nextSnapshot
        return currentSelection
      }
      memoizedSnapshot = nextSnapshot
      return (memoizedSelection = nextSelection)
    }
    return [
      () => memoizedSelector(getSnapshot()),
      getServerSnapshot === undefined ? undefined : () => memoizedSelector(getServerSnapshot()),
    ]
  }, [getSnapshot, getServerSnapshot, selector, isEqual])
  const value = useSyncExternalStore(subscribe, getSelection, getServerSelection)
  useEffect(() => {
    inst.hasValue = true
    inst.value = value
  }, [value])
  useDebugValue(value)
  return value
}
export default { useSyncExternalStoreWithSelector }
`

/** Structural subset of Vite's `Plugin`, so this file needs no `vite` import. */
export interface CmsVitePlugin {
  name: string
  enforce: 'pre'
  config: () => {
    ssr: { noExternal: Array<string | RegExp> }
    optimizeDeps: { exclude: Array<string> }
  }
  resolveId: (
    id: string,
    importer: string | undefined,
    options?: { ssr?: boolean },
  ) => string | undefined
  load: (id: string) => string | undefined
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
    resolveId: (id, _importer, resolveOptions) => {
      if (!resolveOptions?.ssr) return undefined
      if (WITH_SELECTOR.test(id)) return WITH_SELECTOR_ID
      if (SHIM.test(id)) return SHIM_ID
      return undefined
    },
    load: (id) => {
      if (id === SHIM_ID) return SHIM_SOURCE
      if (id === WITH_SELECTOR_ID) return WITH_SELECTOR_SOURCE
      return undefined
    },
  }
}
