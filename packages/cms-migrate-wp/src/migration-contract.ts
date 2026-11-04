/**
 * Generic, source-agnostic migration contract.
 *
 * These interfaces capture the reusable shape of the WordPress evacuation
 * engine so future migrators (Ghost, Drupal, etc.) can implement the same
 * seam instead of everything being WordPress-local. The WP-specific types in
 * `./types` extend/satisfy these generic interfaces; nothing here is
 * WordPress-aware.
 *
 * This module currently lives in `@tanstack/cms-migrate-wp` and is intended
 * to be promoted to a shared package later.
 */

/**
 * The generic intermediate representation (IR) of a single piece of migrated
 * content, independent of the source CMS. A source adapter yields entities of
 * this shape; the pipeline consumes them to produce documents.
 *
 * Source-specific adapters (e.g. `WpIrEntity`) extend this with their own
 * fields (ids, post types, taxonomies, etc.).
 */
export interface MigrationIrEntity {
  /** Stable, source-local slug / identifier used to key the document. */
  slug: string
  /** Publication lifecycle state, normalized across sources. */
  status: 'publish' | 'draft' | 'future' | 'private' | string
  /** ISO publication timestamp, or null if never published. */
  publishedAt: string | null
  /** Human-readable title. */
  title: string
  /** Raw (pre-transform) body content as emitted by the source. */
  rawContent: string
  /** Short summary / excerpt. */
  excerpt: string
  /** The original public URL/path this entity was served at on the source. */
  legacyPermalink: string
  /** Arbitrary source-specific metadata bag. */
  meta: Record<string, unknown>
}

/**
 * The result of collecting a source: the site-level metadata plus the full set
 * of intermediate-representation entities.
 *
 * `TSite` and `TEntity` are left open so sources can return richer,
 * source-specific site metadata and entity types.
 */
export interface MigrationSourceResult<
  TSite = unknown,
  TEntity extends MigrationIrEntity = MigrationIrEntity,
> {
  /** Site-level metadata (title, authors, detected plugins, etc.). */
  site: TSite
  /** All intermediate-representation entities extracted from the source. */
  entities: Array<TEntity>
}

/**
 * The contract a migration source implements. Modeled on how the WordPress
 * pipeline consumes its ingest stage (`parseWxrToIr` / `crawlWpRestApi`),
 * which returns `{ site, entities }` and optionally streams entities.
 */
export interface MigrationSource<
  TSite = unknown,
  TEntity extends MigrationIrEntity = MigrationIrEntity,
> {
  /** Stable identifier for the source (e.g. `'wordpress'`, `'ghost'`). */
  readonly name: string
  /**
   * Collect the full source into site metadata + IR entities. This mirrors the
   * batch shape the pipeline currently consumes.
   */
  collect: () => Promise<MigrationSourceResult<TSite, TEntity>>
  /**
   * Optional streaming entry point for large sources, mirroring
   * `streamWxrEntities`. When present, callers may iterate entities lazily.
   */
  stream?: () => AsyncGenerator<TEntity, void, unknown>
}

/**
 * A single legacy → new URL redirect, source-agnostic. Source adapters
 * (e.g. WordPress) extend this with their own provenance fields.
 */
export interface MigrationRedirect {
  /** Legacy source path/URL. */
  from: string
  /** New destination path/URL. */
  to: string
  /** HTTP status code to emit for the redirect. */
  statusCode: 301 | 302 | 307
  /** Whether the redirect is permanent. */
  permanent: boolean
}

/**
 * A single progress step emitted while a migration runs. `stage` is left as a
 * `string` at the generic level so each source can define its own stage union
 * (as WordPress does with `EvacuationProgressStep`).
 */
export interface MigrationProgressStep {
  /** The pipeline stage this step belongs to. */
  stage: string
  /** Human-readable progress message. */
  message: string
  /** Optional count associated with the step (entities, docs, etc.). */
  count?: number
}

/** Running progress log for a migration. */
export type MigrationProgress = Array<MigrationProgressStep>

/**
 * Generic byte-level and network injection seams shared by every migration.
 * Sources inject custom `fetch`, media loaders/uploaders, and a progress
 * listener for test fixtures, rate-limited environments, and streaming UIs.
 */
export interface MigrationIo<
  TStep extends MigrationProgressStep = MigrationProgressStep,
> {
  /** Custom fetch implementation (for tests or rate-limited environments). */
  fetchFn?: typeof fetch
  /** Custom media byte loader (for local/test fixtures). */
  loadMediaBytes?: (url: string) => Promise<Uint8Array | null>
  /** Custom media uploader (defaults to the CMS media store when available). */
  uploadMediaBytes?: (
    bytes: Uint8Array,
    options: { filename?: string; alt?: string; hintMime?: string },
  ) => Promise<{ id: string; url: string; mime: string; ext: string }>
  /** Progress listener for streaming UI updates. */
  onProgress?: (step: TStep) => void
}

/**
 * Base options for any migration run. Source-specific option types
 * (e.g. `EvacuateWpOptions`) extend this to add their own inputs (source
 * location, target mode, etc.).
 */
export interface MigrationOptions<
  TStep extends MigrationProgressStep = MigrationProgressStep,
> extends MigrationIo<TStep> {
  /** Output directory when emitting code or JSONL artifacts. */
  outDir?: string
}

/**
 * The generic, source-agnostic result of a migration run. Source-specific
 * result types (e.g. `EvacuateWpResult`) extend this to add their own
 * artifacts (inferred schemas, rehosted media, detected skills, etc.).
 *
 * `TDocument` and `TRedirect` are open so sources can return richer document
 * and redirect shapes while still satisfying the generic contract.
 */
export interface MigrationResult<
  TDocument = unknown,
  TRedirect extends MigrationRedirect = MigrationRedirect,
  TStep extends MigrationProgressStep = MigrationProgressStep,
> {
  /** Number of IR entities ingested from the source. */
  entitiesCount: number
  /** Documents produced for the target CMS. */
  documents: Array<TDocument>
  /** Legacy → new redirects compiled for zero-link-loss cutover. */
  redirects: Array<TRedirect>
  /** Ordered progress steps recorded during the run. */
  steps: Array<TStep>
  /** Human-review receipt rendered as Markdown. */
  humanReviewReportMarkdown: string
}
