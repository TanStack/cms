/**
 * Normalize a raw `app.bsky.feed.post` record into an `AtpIrRecord` — the
 * connector's intermediate representation. Pure: no network, no SDK.
 */
import { parseAtUri } from '../client'
import type { AtpEmbedRef, AtpIrRecord } from '../types'
import type { JsonValue } from '@tanstack/cms-core'

export interface RawRecordInput {
  uri: string
  cid: string
  authorDid?: string
  authorHandle?: string
  value: JsonValue
}

function str(v: JsonValue | undefined): string {
  return typeof v === 'string' ? v : ''
}

function obj(v: JsonValue | undefined): Record<string, JsonValue> | null {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, JsonValue>)
    : null
}

/**
 * Pull the blob CID out of a blob value. Handles both the DAG-JSON wire form
 * (`{ ref: { $link } }` / `{ cid }`) and the hydrated `BlobRef`/`CID` instances
 * that `@atproto/api` returns, whose `ref` is a CID object with no `$link`
 * property but whose `toString()` is the CID string.
 */
function blobCid(v: JsonValue | undefined): string | undefined {
  const o = obj(v)
  if (!o) return undefined
  const ref = o.ref
  if (ref && typeof ref === 'object' && !Array.isArray(ref)) {
    const link = (ref as Record<string, JsonValue>).$link
    if (typeof link === 'string') return link
    const s = String(ref)
    if (s && s !== '[object Object]') return s
  }
  if (typeof ref === 'string') return ref
  if (typeof o.cid === 'string') return o.cid
  return undefined
}

/** Parse an `embed` value into zero or more normalized embed refs. */
export function parseEmbeds(embed: JsonValue | undefined): Array<AtpEmbedRef> {
  const e = obj(embed)
  if (!e) return []
  const type = str(e.$type)
  const out: Array<AtpEmbedRef> = []

  // recordWithMedia wraps the real media under `.media`.
  const media =
    type === 'app.bsky.embed.recordWithMedia#view' || e.media
      ? (obj(e.media) ?? e)
      : e

  const images = media.images
  if (Array.isArray(images)) {
    for (const img of images) {
      const io = obj(img)
      if (!io) continue
      out.push({
        kind: 'image',
        blobCid: blobCid(io.image),
        alt: str(io.alt),
      })
    }
  }

  if (media.video) {
    out.push({ kind: 'video', blobCid: blobCid(media.video) })
  }

  const external = obj(media.external) ?? obj(e.external)
  if (external) {
    out.push({
      kind: 'external',
      uri: str(external.uri),
      title: str(external.title),
      description: str(external.description),
      thumbBlobCid: blobCid(external.thumb),
    })
  }

  return out
}

/** Normalize one raw post record into an `AtpIrRecord`. */
export function normalizeRecord(input: RawRecordInput): AtpIrRecord {
  const value = obj(input.value) ?? {}
  const { did, rkey } = parseAtUri(input.uri)
  const reply = obj(value.reply)
  const replyParent = reply ? obj(reply.parent) : null
  const langs = Array.isArray(value.langs)
    ? value.langs.filter((l): l is string => typeof l === 'string')
    : undefined

  return {
    uri: input.uri,
    cid: input.cid,
    rkey,
    authorDid: input.authorDid || did,
    ...(input.authorHandle ? { authorHandle: input.authorHandle } : {}),
    text: str(value.text),
    createdAt: str(value.createdAt),
    ...(langs && langs.length ? { langs } : {}),
    ...(replyParent && typeof replyParent.uri === 'string'
      ? { replyParentUri: replyParent.uri }
      : {}),
    embeds: parseEmbeds(value.embed),
    raw: input.value,
  }
}
