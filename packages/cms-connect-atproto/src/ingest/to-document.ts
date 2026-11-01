/**
 * Map a normalized `AtpIrRecord` to a CMS document. Pure.
 *
 * The document id is the record's `rkey` (stable and unique within a repo), so
 * re-importing the same post upserts rather than duplicating — the basis for
 * dedup in both backfill and live sync. `source: 'inbound'` lets the publish
 * handler ignore imported posts, preventing a round-trip loop.
 */
import { truncateGraphemes } from '../publish/graphemes'
import type { AtpIrRecord } from '../types'
import type { JsonValue } from '@tanstack/cms-core'

export interface AtpDocument {
  /** CMS document id — the AT Proto rkey. */
  id: string
  doc: Record<string, JsonValue>
}

/** Derive a short title from the post's first line / sentence. */
export function deriveTitle(text: string): string {
  const firstLine = (text.split('\n').find((l) => l.trim()) ?? '').trim()
  const base = firstLine || text.trim()
  if (!base) return 'Untitled post'
  return truncateGraphemes(base, 80)
}

/**
 * Map a record to a document shaped for the connector's `atproto_posts`
 * collection (see the skill manifest). Media URLs can be rewritten first via
 * `blobUrls` (blob CID → rehosted CMS URL).
 */
export function recordToDocument(
  record: AtpIrRecord,
  blobUrls: ReadonlyMap<string, string> = new Map(),
): AtpDocument {
  const embeds: Array<JsonValue> = record.embeds.map((e) => {
    const url = e.blobCid ? blobUrls.get(e.blobCid) : undefined
    return {
      kind: e.kind,
      ...(e.alt ? { alt: e.alt } : {}),
      ...(e.uri ? { uri: e.uri } : {}),
      ...(e.title ? { title: e.title } : {}),
      ...(e.description ? { description: e.description } : {}),
      ...(e.blobCid ? { blobCid: e.blobCid } : {}),
      ...(url ? { url } : {}),
    }
  })

  return {
    id: record.rkey,
    doc: {
      title: deriveTitle(record.text),
      text: record.text,
      atUri: record.uri,
      cid: record.cid,
      authorDid: record.authorDid,
      ...(record.authorHandle ? { authorHandle: record.authorHandle } : {}),
      postedAt: record.createdAt,
      ...(record.replyParentUri
        ? { replyParentUri: record.replyParentUri }
        : {}),
      source: 'inbound',
      embeds,
      published: true,
    },
  }
}
