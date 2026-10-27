/**
 * Execute a `PostPlan`: upload any image blob, resolve mention DIDs, attach
 * byte-indexed facets, and write the post (threading replies when the plan has
 * more than one text). All network I/O lives here; `to-post.ts` stays pure.
 */
import { sniffMedia } from '@tanstack/cms-core/media'
import { docToPostPlan } from './to-post'
import { detectFacets, detectMentionSpans } from './facets'
import type { AtpClient } from '../client'
import type {
  AtpFacet,
  AtpPublishMapping,
  AtpPublishResult,
  BlobRef,
  BskyEmbed,
  BskyPostRecord,
} from '../types'
import type { Doc, JsonValue } from '@tanstack/cms-core'

export interface PublishDeps {
  client: AtpClient
  /** Fetch used to download a CMS media URL for the image embed. */
  fetchFn?: typeof fetch
  /** ISO timestamp source (injectable for deterministic tests). */
  now?: () => string
}

export interface PublishDocumentInput {
  doc: Doc
  mapping: AtpPublishMapping
  deps: PublishDeps
}

/**
 * Publish a document as a Bluesky post (threaded when long). Returns a
 * `skipped` result when there's nothing to post.
 */
export async function publishDocument(
  input: PublishDocumentInput,
): Promise<AtpPublishResult> {
  const { doc, mapping, deps } = input
  const plan = docToPostPlan(doc, mapping)

  const hasText = plan.texts.some((t) => t.trim().length > 0)
  if (!hasText && !plan.image) {
    return { action: 'skipped', reason: 'no text or media to post' }
  }

  const createdAt = (deps.now ?? (() => new Date().toISOString()))()
  const langs = mapping.langs

  // Build the embed for the root post (image wins; else external card).
  let embed: BskyEmbed | undefined
  if (plan.image) {
    const blob = await tryUploadImage(plan.image.url, deps)
    if (blob) {
      embed = {
        $type: 'app.bsky.embed.images',
        images: [{ image: blob, alt: plan.image.alt }],
      }
    }
  }
  if (!embed && plan.external) {
    embed = {
      $type: 'app.bsky.embed.external',
      external: {
        uri: plan.external.uri,
        title: plan.external.title,
        description: plan.external.description,
      },
    }
  }

  // Write the root post.
  const rootText = plan.texts[0] ?? ''
  const rootRecord: BskyPostRecord = {
    $type: 'app.bsky.feed.post',
    text: rootText,
    createdAt,
    ...(langs && langs.length ? { langs } : {}),
    ...(await facetsFor(rootText, deps.client)),
    ...(embed ? { embed } : {}),
  }
  const root = await deps.client.createRecord({
    collection: 'app.bsky.feed.post',
    // oxlint-disable-next-line eslint-js/no-restricted-syntax -- BskyPostRecord is a JSON object literal widened to JsonValue for the client.
    record: rootRecord as unknown as JsonValue,
  })

  // Thread the rest as replies.
  const threadUris: Array<string> = []
  let parent = root
  for (let i = 1; i < plan.texts.length; i++) {
    const text = plan.texts[i] ?? ''
    const record: BskyPostRecord = {
      $type: 'app.bsky.feed.post',
      text,
      createdAt,
      ...(langs && langs.length ? { langs } : {}),
      ...(await facetsFor(text, deps.client)),
      reply: { root, parent },
    }
    const ref = await deps.client.createRecord({
      collection: 'app.bsky.feed.post',
      // oxlint-disable-next-line eslint-js/no-restricted-syntax -- BskyPostRecord is a JSON object literal widened to JsonValue for the client.
      record: record as unknown as JsonValue,
    })
    threadUris.push(ref.uri)
    parent = ref
  }

  return {
    action: 'created',
    uri: root.uri,
    cid: root.cid,
    text: rootText,
    ...(threadUris.length ? { threadUris } : {}),
  }
}

/** Delete a previously-published post (used on unpublish/delete). */
export async function unpublishPost(
  client: AtpClient,
  uri: string,
): Promise<AtpPublishResult> {
  const rkey = uri.split('/').pop() ?? ''
  if (!rkey) return { action: 'skipped', reason: `bad uri: ${uri}` }
  await client.deleteRecord({ collection: 'app.bsky.feed.post', rkey })
  return { action: 'deleted', uri }
}

/** Compute `{ facets }` for a text (links/tags + resolved mentions). */
async function facetsFor(
  text: string,
  client: AtpClient,
): Promise<{ facets?: Array<AtpFacet> }> {
  const facets = detectFacets(text)
  for (const span of detectMentionSpans(text)) {
    try {
      const did = await client.resolveHandle(span.handle)
      facets.push({
        index: { byteStart: span.byteStart, byteEnd: span.byteEnd },
        features: [{ $type: 'app.bsky.richtext.facet#mention', did }],
      })
    } catch {
      // Unknown handle: leave it as plain text.
    }
  }
  if (!facets.length) return {}
  facets.sort((a, b) => a.index.byteStart - b.index.byteStart)
  return { facets }
}

/** Download a media URL and upload it as a blob; null on any failure. */
async function tryUploadImage(
  url: string,
  deps: PublishDeps,
): Promise<BlobRef | null> {
  const fetchFn = deps.fetchFn ?? globalThis.fetch
  if (!fetchFn) return null
  try {
    const res = await fetchFn(url)
    if (!res.ok) return null
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (!bytes.byteLength) return null
    const sniffed = sniffMedia(bytes)
    const mime = sniffed?.mime ?? 'application/octet-stream'
    return await deps.client.uploadBlob(bytes, mime)
  } catch {
    return null
  }
}
