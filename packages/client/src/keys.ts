/**
 * Shared query-key scheme for `@tanstack/cms-client`.
 *
 * Both `./db` (TanStack DB collections) and `./query` (plain React Query)
 * use **the same key shape** so that `subscribeCmsCollectionEvents`
 * invalidations hit whichever cache the caller is using.
 *
 * Shape: `['cms', <scope>, <collection>]`
 *
 * - `scope` is taken from `cms.cacheScope` when set, or derived from the
 *   `CmsClient` object identity so that two clients pointing at different
 *   APIs cannot collide inside the same `QueryClient`. A client with a read
 *   `mode` appends it (`<scope>:live`), so live and edit reads never share
 *   an entry.
 */
import type { CmsClient } from './client'

const clientScopes = new WeakMap<CmsClient, string>()
let nextClientScope = 0

/**
 * Return the three-segment query key for a CMS collection.
 * The key is stable across calls for the same `(cms, collection)` pair.
 */
export function collectionKey(
  cms: CmsClient,
  collection: string,
): [string, string, string] {
  let scope = cms.cacheScope || clientScopes.get(cms)
  if (!scope) {
    scope = `client:${++nextClientScope}`
    clientScopes.set(cms, scope)
  }
  return ['cms', cms.mode ? `${scope}:${cms.mode}` : scope, collection]
}

/**
 * A stable string that uniquely identifies a `(cms, collection)` pair.
 * Used as map keys for the live-subscription registry.
 */
export function collectionKeyString(
  cms: CmsClient,
  collection: string,
): string {
  return JSON.stringify(collectionKey(cms, collection))
}
