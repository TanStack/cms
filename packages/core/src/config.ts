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
import type { CmsAuthConfig } from './lib/auth'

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
export interface CmsAiConfig {
  /** Optional factory returning a `@tanstack/ai` text adapter (e.g. OpenAI, Anthropic, Gemini, Ollama). */
  textAdapter?: () => unknown
  /** Optional factory returning a `@tanstack/ai` image adapter. */
  imageAdapter?: () => unknown
}

/** Optional authentication settings for the HTTP MCP endpoint (`/api/mcp`). */
export interface CmsMcpConfig {
  /** Optional Bearer token / API key required on `/api/mcp` requests. */
  apiKey?: string
  /** If true, `/api/mcp` requires an authenticated admin session or valid Bearer token. */
  requireAuth?: boolean
}

export interface CmsConfig {
  /** Content collections, keyed by name (e.g. `page`, `post`). */
  collections: Record<string, Collection>
  /** The block palette available to `blocks` fields. */
  blockTypes: Array<BlockType>
  /**
   * Directory for the SQLite store (`.data/cms.db`) + uploaded media. Defaults
   * to `.data` under the process cwd (i.e. the app being run).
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
  /** Optional `@tanstack/ai` text and image adapter configuration. */
  ai?: CmsAiConfig
  /** Optional MCP server security configuration. */
  mcp?: CmsMcpConfig
}

/** Module augmentation target for end-to-end CMS type registration. */
export interface Register {
  // Users can augment: cms: typeof cms
}

const GLOBAL_CONFIG_KEY = '__tanstack_cms_config__' as const

type GlobalWithCms = typeof globalThis & {
  [GLOBAL_CONFIG_KEY]?: CmsConfig
}

let current: CmsConfig | null = null

/** Register the CMS content model. Call once, at app startup. */
export function defineCms<const TConfig extends CmsConfig>(
  config: TConfig,
): TConfig {
  current = config
  ;(globalThis as GlobalWithCms)[GLOBAL_CONFIG_KEY] = config
  return config
}

/** Read the registered config. Throws if `defineCms` has not run yet. */
export function getCmsConfig(): CmsConfig {
  const resolved = current ?? (globalThis as GlobalWithCms)[GLOBAL_CONFIG_KEY]
  if (!resolved) {
    throw new Error(
      'CMS config not registered. Call defineCms({ collections, blockTypes }) ' +
        'in your app entry (see examples/blog/src/cms.config.ts) before using the CMS.',
    )
  }
  current = resolved
  return resolved
}
