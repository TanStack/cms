/**
 * One-time backfill of an actor's posts.
 *
 * Two modes: `repo` walks the authenticated-readable repo via
 * `com.atproto.repo.listRecords` (authoritative, includes replies); `feed`
 * walks `app.bsky.feed.getAuthorFeed` (the public AppView view). Both paginate
 * by cursor and stop at `maxRecords`.
 */
import { DEFAULT_POST_COLLECTION } from '../client'
import { normalizeRecord } from './normalize'
import type { AtpClient } from '../client'
import type { AtpIrRecord } from '../types'

export interface BackfillOptions {
  /** Handle or DID to pull from. */
  actor: string
  /** Record NSID to read in `repo` mode (default `app.bsky.feed.post`). */
  recordCollection?: string
  /** Page size (default 50, AppView max 100). */
  limit?: number
  /** Hard cap on total records fetched (default unlimited). */
  maxRecords?: number
  /** Ingest strategy (default `repo`). */
  mode?: 'repo' | 'feed'
  /** Progress callback. */
  onProgress?: (count: number) => void
}

/** Resolve a handle to a DID (passes `did:` identifiers through). */
export async function resolveActorDid(
  client: AtpClient,
  actor: string,
): Promise<string> {
  if (actor.startsWith('did:')) return actor
  return client.resolveHandle(actor)
}

/** Fetch an actor's posts as normalized IR records. */
export async function backfillRepo(
  client: AtpClient,
  options: BackfillOptions,
): Promise<Array<AtpIrRecord>> {
  const mode = options.mode ?? 'repo'
  const limit = options.limit ?? 50
  const max = options.maxRecords ?? Infinity
  const out: Array<AtpIrRecord> = []
  let cursor: string | undefined

  if (mode === 'feed') {
    do {
      const page = await client.getAuthorFeed({
        actor: options.actor,
        cursor,
        limit,
      })
      for (const item of page.feed) {
        out.push(
          normalizeRecord({
            uri: item.uri,
            cid: item.cid,
            authorDid: item.authorDid,
            ...(item.authorHandle ? { authorHandle: item.authorHandle } : {}),
            value: item.record,
          }),
        )
        if (out.length >= max) break
      }
      options.onProgress?.(out.length)
      cursor = page.cursor
    } while (cursor && out.length < max)
    return out.slice(0, max === Infinity ? undefined : max)
  }

  const did = await resolveActorDid(client, options.actor)
  const collection = options.recordCollection ?? DEFAULT_POST_COLLECTION
  do {
    const page = await client.listRecords({
      repo: did,
      collection,
      cursor,
      limit,
    })
    for (const rec of page.records) {
      out.push(
        normalizeRecord({
          uri: rec.uri,
          cid: rec.cid,
          authorDid: did,
          value: rec.value,
        }),
      )
      if (out.length >= max) break
    }
    options.onProgress?.(out.length)
    cursor = page.cursor
  } while (cursor && out.length < max)

  return max === Infinity ? out : out.slice(0, max)
}
