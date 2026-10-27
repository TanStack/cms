/**
 * `@tanstack/cms-connect-atproto` — a bidirectional AT Protocol (Bluesky)
 * connector for TanStack CMS.
 *
 * - **Publish:** map a CMS document to a native `app.bsky.feed.post` (teaser +
 *   canonical link, media as a blob embed, long content threaded).
 * - **Source:** ingest an actor's repo/feed via one-time backfill or ongoing
 *   live sync, rehosting blobs into the CMS media store.
 *
 * Wire the publish path into `defineEventHandler({ on: 'document.published' })`
 * and the sync path into a `{ on: 'cron' }` handler — see
 * `@tanstack/cms-skills`'s `connect-atproto` skill for the generated wiring.
 */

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
