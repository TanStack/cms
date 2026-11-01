/**
 * Rehost AT Proto blobs into the CMS media store.
 *
 * Mirrors the WordPress rehoster's shape — a bounded worker pool with SHA-256
 * dedup and content sniffing (`@tanstack/cms-core/media`) — but keys on the
 * blob CID rather than a URL, and downloads bytes through `AtpClient` (the PDS
 * `sync.getBlob` endpoint). Returns a `blobCid → canonical CMS URL` map used to
 * rewrite embeds when building documents.
 */
import { createHash } from 'node:crypto'
import {
  imageDimensions,
  sniffMedia,
  sniffVideo,
} from '@tanstack/cms-core/media'
import type { AtpClient } from '../client'
import type { AtpIrRecord } from '../types'

export interface BlobRehosterOptions {
  /** Bounded worker-pool concurrency (default 8). */
  concurrency?: number
  /** Override blob download (defaults to `client.downloadBlob`). */
  downloadBlob?: (did: string, cid: string) => Promise<Uint8Array | null>
  /** Upload handler; when omitted the blob is skipped (CID left un-rehosted). */
  uploadMediaBytes?: (
    bytes: Uint8Array,
    options: { filename?: string; alt?: string; hintMime?: string },
  ) => Promise<{ id: string; url: string; mime: string; ext: string }>
}

export interface RehostedBlob {
  blobCid: string
  url: string
  mime: string
  ext: string
  sha256: string
  sizeBytes: number
  width?: number
  height?: number
  deduplicated: boolean
}

interface BlobJob {
  cid: string
  did: string
  alt?: string
}

/** Collect the unique (cid, did) blob jobs referenced across records. */
function collectJobs(records: ReadonlyArray<AtpIrRecord>): Array<BlobJob> {
  const seen = new Map<string, BlobJob>()
  for (const rec of records) {
    for (const embed of rec.embeds) {
      for (const cid of [embed.blobCid, embed.thumbBlobCid]) {
        if (cid && !seen.has(cid)) {
          seen.set(cid, {
            cid,
            did: rec.authorDid,
            ...(embed.alt ? { alt: embed.alt } : {}),
          })
        }
      }
    }
  }
  return Array.from(seen.values())
}

/**
 * Download, dedup, sniff, and upload every blob referenced by `records`.
 * Returns a `blobCid → url` map (only successfully-rehosted blobs appear).
 */
export async function rehostBlobs(
  records: ReadonlyArray<AtpIrRecord>,
  client: AtpClient,
  options: BlobRehosterOptions = {},
): Promise<{ urlMap: Map<string, string>; assets: Array<RehostedBlob> }> {
  const jobs = collectJobs(records)
  const concurrency = Math.max(1, options.concurrency ?? 8)
  const download =
    options.downloadBlob ?? ((did, cid) => client.downloadBlob(did, cid))

  const urlMap = new Map<string, string>()
  const assets: Array<RehostedBlob> = []
  // Keyed by SHA-256: the in-flight (or settled) upload. Stored *synchronously*
  // so concurrent workers with identical bytes dedup onto one upload.
  type Canonical = Omit<RehostedBlob, 'blobCid' | 'deduplicated'>
  const shaCache = new Map<string, Promise<Canonical | null>>()

  let cursor = 0
  async function worker(): Promise<void> {
    while (cursor < jobs.length) {
      const job = jobs[cursor++]
      if (!job) continue
      let bytes: Uint8Array | null = null
      try {
        bytes = await download(job.did, job.cid)
      } catch {
        bytes = null
      }
      if (!bytes || bytes.byteLength === 0) continue

      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const existing = shaCache.get(sha256)
      const pending = existing ?? uploadCanonical(bytes, sha256, job.alt)
      if (!existing) shaCache.set(sha256, pending)
      const canonical = await pending
      if (!canonical) continue

      urlMap.set(job.cid, canonical.url)
      assets.push({
        ...canonical,
        blobCid: job.cid,
        deduplicated: Boolean(existing),
      })
    }
  }

  async function uploadCanonical(
    bytes: Uint8Array,
    sha256: string,
    alt?: string,
  ): Promise<Canonical | null> {
    const sniffed = sniffVideo(bytes) ?? sniffMedia(bytes)
    if (!sniffed || !options.uploadMediaBytes) return null
    const dims = imageDimensions(bytes, sniffed.ext)
    const uploaded = await options.uploadMediaBytes(bytes, {
      filename: `${sha256.slice(0, 16)}.${sniffed.ext}`,
      ...(alt ? { alt } : {}),
      hintMime: sniffed.mime,
    })
    return {
      url: uploaded.url,
      mime: uploaded.mime || sniffed.mime,
      ext: uploaded.ext || sniffed.ext,
      sha256,
      sizeBytes: bytes.byteLength,
      ...(dims?.width !== undefined ? { width: dims.width } : {}),
      ...(dims?.height !== undefined ? { height: dims.height } : {}),
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length || 1) }, () =>
      worker(),
    ),
  )
  return { urlMap, assets }
}
