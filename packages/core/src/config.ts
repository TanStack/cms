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
import type { BlockType, Collection, Doc } from './schema'

/** The seed store an app ships so a fresh install isn't empty. */
export interface SeedStore {
  documents: Record<string, Record<string, Doc>>
}

export interface CmsConfig {
  /** Content collections, keyed by name (e.g. `page`, `post`). */
  collections: Record<string, Collection>
  /** The block palette available to `blocks` fields. */
  blockTypes: Array<BlockType>
  /**
   * Directory for the JSON store + uploaded media. Defaults to `.data` under
   * the process cwd (i.e. the app being run).
   */
  dataDir?: string
  /** Optional initial content, written on first run when no store exists. */
  seed?: SeedStore
}

let current: CmsConfig | null = null

/** Register the CMS content model. Call once, at app startup. */
export function defineCms(config: CmsConfig): CmsConfig {
  current = config
  return config
}

/** Read the registered config. Throws if `defineCms` has not run yet. */
export function getCmsConfig(): CmsConfig {
  if (!current) {
    throw new Error(
      'CMS config not registered. Call defineCms({ collections, blockTypes }) ' +
        'in your app entry (see examples/blog/src/cms.config.ts) before using the CMS.',
    )
  }
  return current
}
