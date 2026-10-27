/**
 * Ongoing live sync: fetch posts newer than a stored watermark.
 *
 * `getAuthorFeed` returns newest-first, so we page forward only until we cross
 * the `sinceIso` watermark, then stop. The returned `cursor` is the newest
 * `createdAt` seen — persist it and pass it back next pass. This is the polling
 * path used by the skill's cron handler; a Jetstream/firehose variant can land
 * later behind the same `SyncResult` shape.
 */
import { normalizeRecord } from './normalize'
import type { AtpClient } from '../client'
import type { AtpIrRecord } from '../types'

export interface SyncOptions {
  /** Handle or DID to pull from. */
  actor: string
  /** ISO watermark; only records strictly newer are returned. */
  sinceIso?: string
  /** Page size (default 50). */
  limit?: number
  /** Safety cap on records fetched in one pass (default 500). */
  maxRecords?: number
}

export interface SyncResult {
  /** New records, oldest-first (ready to upsert in chronological order). */
  records: Array<AtpIrRecord>
  /** Newest `createdAt` observed — the next watermark (undefined if none). */
  cursor?: string
}

/** Pull records newer than `sinceIso` from an actor's feed. */
export async function syncSince(
  client: AtpClient,
  options: SyncOptions,
): Promise<SyncResult> {
  const limit = options.limit ?? 50
  const max = options.maxRecords ?? 500
  const since = options.sinceIso ? Date.parse(options.sinceIso) : -Infinity

  const fresh: Array<AtpIrRecord> = []
  let newest: string | undefined = options.sinceIso
  let newestMs = since
  let cursor: string | undefined
  let reachedWatermark = false

  while (!reachedWatermark && fresh.length < max) {
    const page = await client.getAuthorFeed({
      actor: options.actor,
      cursor,
      limit,
    })
    if (!page.feed.length) break

    for (const item of page.feed) {
      const record = normalizeRecord({
        uri: item.uri,
        cid: item.cid,
        authorDid: item.authorDid,
        ...(item.authorHandle ? { authorHandle: item.authorHandle } : {}),
        value: item.record,
      })
      const ms = Date.parse(record.createdAt)
      if (Number.isFinite(ms) && ms <= since) {
        reachedWatermark = true
        break
      }
      fresh.push(record)
      if (Number.isFinite(ms) && ms > newestMs) {
        newestMs = ms
        newest = record.createdAt
      }
      if (fresh.length >= max) break
    }

    cursor = page.cursor
    if (!cursor) break
  }

  // Feed is newest-first; return chronological so upserts apply in order.
  fresh.reverse()
  return { records: fresh, ...(newest ? { cursor: newest } : {}) }
}
