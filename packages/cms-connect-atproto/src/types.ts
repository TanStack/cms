/**
 * Shared types for the AT Protocol connector.
 *
 * These are deliberately self-contained — they do NOT import from
 * `@atproto/api` — so the pure logic (facets, graphemes, mappers, normalize)
 * typechecks and unit-tests without the SDK installed. The SDK is only touched
 * at the `AtpClient` boundary in `client.ts`.
 */
import type { JsonValue } from '@tanstack/cms-core'

/** A content-addressed reference to a record on a PDS. */
export interface AtpStrongRef {
  uri: string
  cid: string
}

/** A `blob` ref as embedded in a record (the shape `uploadBlob` returns). */
export interface BlobRef {
  $type: 'blob'
  ref: { $link: string }
  mimeType: string
  size: number
}

// ---------------------------------------------------------------------------
// Rich text facets (byte-indexed ranges over the UTF-8 encoding of `text`).
// ---------------------------------------------------------------------------

export type AtpFacetFeature =
  | { $type: 'app.bsky.richtext.facet#link'; uri: string }
  | { $type: 'app.bsky.richtext.facet#mention'; did: string }
  | { $type: 'app.bsky.richtext.facet#tag'; tag: string }

export interface AtpFacet {
  index: { byteStart: number; byteEnd: number }
  features: Array<AtpFacetFeature>
}

/** A detected `@handle` span awaiting DID resolution (resolution needs a client). */
export interface MentionSpan {
  handle: string
  byteStart: number
  byteEnd: number
}

// ---------------------------------------------------------------------------
// Post records (`app.bsky.feed.post`).
// ---------------------------------------------------------------------------

export interface BskyImageEmbed {
  $type: 'app.bsky.embed.images'
  images: Array<{
    image: BlobRef
    alt: string
    aspectRatio?: { width: number; height: number }
  }>
}

export interface BskyExternalEmbed {
  $type: 'app.bsky.embed.external'
  external: {
    uri: string
    title: string
    description: string
    thumb?: BlobRef
  }
}

export type BskyEmbed = BskyImageEmbed | BskyExternalEmbed

export interface BskyPostRecord {
  $type: 'app.bsky.feed.post'
  text: string
  createdAt: string
  langs?: Array<string>
  facets?: Array<AtpFacet>
  embed?: BskyEmbed
  reply?: { root: AtpStrongRef; parent: AtpStrongRef }
}

// ---------------------------------------------------------------------------
// Ingest intermediate representation (one normalized record).
// ---------------------------------------------------------------------------

export interface AtpEmbedRef {
  kind: 'image' | 'video' | 'external'
  /** Blob CID for image/video embeds (resolve via `AtpClient.downloadBlob`). */
  blobCid?: string
  mimeType?: string
  alt?: string
  /** External-card fields. */
  uri?: string
  title?: string
  description?: string
  thumbBlobCid?: string
}

export interface AtpIrRecord {
  /** `at://did/collection/rkey` */
  uri: string
  cid: string
  rkey: string
  authorDid: string
  authorHandle?: string
  /** Plain text of the post (what we map into a markdown field). */
  text: string
  createdAt: string
  langs?: Array<string>
  replyParentUri?: string
  embeds: Array<AtpEmbedRef>
  /** The original record value, preserved verbatim. */
  raw: JsonValue
}

// ---------------------------------------------------------------------------
// Connector configuration.
// ---------------------------------------------------------------------------

/** How a single CMS collection maps onto an outbound Bluesky post. */
export interface AtpPublishMapping {
  /** Opt the collection into syndication (default: false). */
  enabled?: boolean
  /** Field used for the teaser body (falls back to summary/title discovery). */
  textField?: string
  /** Canonical URL base; the link is `linkBase + doc[slugField]`. */
  linkBase?: string
  /** Field name that holds the document slug/path (default: `slug`). */
  slugField?: string
  /** Field holding a complete canonical URL (wins over linkBase + slug). */
  linkField?: string
  /** Image/asset field to attach as an `images` embed. */
  imageField?: string
  /** Thread long content instead of truncating to the first post. */
  thread?: boolean
  /** BCP-47 language tags recorded on the post. */
  langs?: Array<string>
}

/** How an external actor's feed maps into a CMS collection on ingest. */
export interface AtpSyncMapping {
  /** Handle or DID to pull from. */
  actor: string
  /** CMS collection to upsert normalized records into. */
  collection: string
  /** Record collection NSID to read (default `app.bsky.feed.post`). */
  recordCollection?: string
  /** Page size for pagination (default 50). */
  limit?: number
}

export interface AtpConnectorConfig {
  /** PDS/entryway service URL (default `https://bsky.social`). */
  service?: string
  /** Login identifier (handle or email); falls back to `ATP_IDENTIFIER` env. */
  identifier?: string
  /** App password; falls back to `ATP_APP_PASSWORD` env. */
  appPassword?: string
  /** Outbound publish mappings keyed by CMS collection name. */
  publish?: Record<string, AtpPublishMapping>
  /** Inbound sync mappings. */
  sync?: Array<AtpSyncMapping>
}

// ---------------------------------------------------------------------------
// Results.
// ---------------------------------------------------------------------------

export interface AtpPublishResult {
  action: 'created' | 'updated' | 'deleted' | 'skipped'
  /** The AT URI of the (root) post, when one was written. */
  uri?: string
  cid?: string
  /** The rendered text of the root post. */
  text?: string
  /** Additional post URIs when the content was threaded. */
  threadUris?: Array<string>
  /** Human-readable reason when `action === 'skipped'`. */
  reason?: string
}
