/**
 * High-level orchestration used by the skill's cron handler and the CLI:
 * fetch records (backfill or live), optionally rehost their blobs, and map
 * them to CMS documents ready to upsert.
 */
import { backfillRepo } from './ingest/backfill'
import { syncSince } from './ingest/live'
import { recordToDocument } from './ingest/to-document'
import { rehostBlobs } from './media/blob-rehoster'
import type { AtpClient } from './client'
import type { BackfillOptions } from './ingest/backfill'
import type { SyncOptions } from './ingest/live'
import type { AtpDocument } from './ingest/to-document'
import type { BlobRehosterOptions, RehostedBlob } from './media/blob-rehoster'
import type { AtpIrRecord } from './types'

export interface RecordsToDocumentsOptions {
  /** When provided, blobs are rehosted and embed URLs rewritten. */
  rehost?: BlobRehosterOptions
}

/** Map records to documents, rehosting blobs first when configured. */
export async function recordsToDocuments(
  records: ReadonlyArray<AtpIrRecord>,
  client: AtpClient,
  options: RecordsToDocumentsOptions = {},
): Promise<{ documents: Array<AtpDocument>; assets: Array<RehostedBlob> }> {
  let urlMap = new Map<string, string>()
  let assets: Array<RehostedBlob> = []
  if (options.rehost?.uploadMediaBytes) {
    const res = await rehostBlobs(records, client, options.rehost)
    urlMap = res.urlMap
    assets = res.assets
  }
  const documents = records.map((r) => recordToDocument(r, urlMap))
  return { documents, assets }
}

/** Backfill an actor's posts straight to CMS documents. */
export async function backfillToDocuments(
  client: AtpClient,
  options: BackfillOptions & RecordsToDocumentsOptions,
): Promise<{ documents: Array<AtpDocument>; assets: Array<RehostedBlob> }> {
  const records = await backfillRepo(client, options)
  return recordsToDocuments(records, client, options)
}

/** Run one live-sync pass, returning documents plus the next watermark. */
export async function syncToDocuments(
  client: AtpClient,
  options: SyncOptions & RecordsToDocumentsOptions,
): Promise<{
  documents: Array<AtpDocument>
  assets: Array<RehostedBlob>
  cursor?: string
}> {
  const { records, cursor } = await syncSince(client, options)
  const mapped = await recordsToDocuments(records, client, options)
  return { ...mapped, ...(cursor ? { cursor } : {}) }
}
