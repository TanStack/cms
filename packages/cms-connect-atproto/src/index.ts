/**
 * `@tanstack/cms-connect-atproto` — a bidirectional AT Protocol (Bluesky)
 * connector for TanStack CMS.
 *
 * - **Publish:** map a CMS document to a native `app.bsky.feed.post` (teaser +
 *   canonical link, media as a blob embed, long content threaded).
 * - **Source:** ingest an actor's repo/feed via one-time backfill or ongoing
 *   live sync, rehosting blobs into the CMS media store.
 *
 * ## Recommended: one-call setup
 *
 * Pass `createAtprotoConnector(config)` as a plugin and the publish/sync event
 * handlers are wired for you — no `defineEventHandler` by hand. It has no
 * collections or routes, so it goes in the runtime config only:
 *
 * ```ts
 * import { defineCms } from '@tanstack/cms-core'
 * import { createAtprotoConnector } from '@tanstack/cms-connect-atproto'
 * import { definition } from './cms.definition'
 *
 * export const cms = defineCms(definition, {
 *   plugins: [
 *     createAtprotoConnector({
 *       publish: { post: { enabled: true, linkBase: 'https://site.com/blog' } },
 *       sync: [{ actor: 'alice.bsky.social', collection: 'atproto_posts' }],
 *     }),
 *   ],
 * })
 * ```
 *
 * The connector registers a `document.published` handler per enabled collection
 * (delegating to `publishDocument`) and a `cron` handler that runs incremental
 * `syncToDocuments` for each `sync` source. The live `@atproto/api` client is
 * only constructed lazily inside a handler, so the optional peer never enters
 * the type graph or bundle at config time.
 *
 * ## Advanced: hand-wiring (escape hatch)
 *
 * The ~30 lower-level functions below (`publishDocument`, `docToPostPlan`,
 * `syncToDocuments`, `backfillToDocuments`, …) remain exported. Compose them
 * yourself behind `defineEventHandler({ on: 'document.published' })` and a
 * `{ on: 'cron' }` handler when you need custom control — see
 * `@tanstack/cms-skills`'s `connect-atproto` skill for the generated wiring.
 */

// One-call factory (recommended path).
export { createAtprotoConnector, DEFAULT_SYNC_SCHEDULE } from './connector'
export type { AtprotoConnectorConfig } from './connector'

// Client boundary.
export {
  createAtpClient,
  resolveCredentials,
  parseAtUri,
  DEFAULT_SERVICE,
  DEFAULT_POST_COLLECTION,
} from './client'
export type { AtpClient, AtpRawRecord, AtpRawFeedItem } from './client'

// Config.
export {
  publishMappingFor,
  isPublishEnabled,
  DEFAULT_TEXT_FIELDS,
  DEFAULT_IMAGE_FIELDS,
  DEFAULT_SLUG_FIELD,
} from './config'

// Publish path.
export { publishDocument, unpublishPost } from './publish/publisher'
export type { PublishDeps, PublishDocumentInput } from './publish/publisher'
export { docToPostPlan, markdownToPlain } from './publish/to-post'
export type { PostPlan } from './publish/to-post'
export { detectFacets, detectMentionSpans, byteLength } from './publish/facets'
export {
  toGraphemes,
  graphemeLength,
  truncateGraphemes,
  splitIntoThread,
  POST_GRAPHEME_LIMIT,
} from './publish/graphemes'

// Ingest path.
export { normalizeRecord, parseEmbeds } from './ingest/normalize'
export type { RawRecordInput } from './ingest/normalize'
export { recordToDocument, deriveTitle } from './ingest/to-document'
export type { AtpDocument } from './ingest/to-document'
export { backfillRepo, resolveActorDid } from './ingest/backfill'
export type { BackfillOptions } from './ingest/backfill'
export { syncSince } from './ingest/live'
export type { SyncOptions, SyncResult } from './ingest/live'

// Media.
export { rehostBlobs } from './media/blob-rehoster'
export type { BlobRehosterOptions, RehostedBlob } from './media/blob-rehoster'

// Orchestration.
export {
  recordsToDocuments,
  backfillToDocuments,
  syncToDocuments,
} from './pipeline'
export type { RecordsToDocumentsOptions } from './pipeline'

// Types.
export type {
  AtpStrongRef,
  BlobRef,
  AtpFacet,
  AtpFacetFeature,
  MentionSpan,
  BskyEmbed,
  BskyImageEmbed,
  BskyExternalEmbed,
  BskyPostRecord,
  AtpEmbedRef,
  AtpIrRecord,
  AtpPublishMapping,
  AtpSyncMapping,
  AtpConnectorConfig,
  AtpPublishResult,
} from './types'
