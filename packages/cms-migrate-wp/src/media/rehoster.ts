import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  imageDimensions,
  sniffMedia,
  sniffVideo,
} from '@tanstack/cms-core/media'
import type { RehostedMediaAsset, WpIrEntity } from '../types'

export interface MediaRehosterOptions {
  /** Bounded worker pool concurrency (default: 10). */
  concurrency?: number
  /** Local `wp-content/uploads` directory path, if migrating from an archive. */
  uploadsDir?: string
  /** Custom fetch function for remote downloads. */
  fetchFn?: typeof fetch
  /** Custom byte loader override. */
  loadMediaBytes?: (url: string) => Promise<Uint8Array | null>
  /** Upload handler (defaults to `@tanstack/cms-core/server` `saveMedia` if configured). */
  uploadMediaBytes?: (
    bytes: Uint8Array,
    options: { filename?: string; alt?: string; hintMime?: string },
  ) => Promise<{ id: string; url: string; mime: string; ext: string }>
}

function extractInlineUploadUrls(htmlOrText: string): Array<string> {
  const urls = new Set<string>()
  const re = /https?:\/\/[^\s"'<>)\]]+\/wp-content\/uploads\/[^\s"'<>)\]]+/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(htmlOrText)) !== null) {
    if (m[0]) urls.add(m[0])
  }
  return Array.from(urls)
}

function filenameFromUrl(url: string): string {
  const clean = url.split(/[?#]/)[0] ?? url
  return clean.split('/').pop() || 'upload.bin'
}

async function defaultLoadMediaBytes(
  url: string,
  uploadsDir?: string,
  fetchFn?: typeof fetch,
): Promise<Uint8Array | null> {
  if (uploadsDir) {
    const marker = '/wp-content/uploads/'
    const idx = url.indexOf(marker)
    const relPath =
      idx !== -1
        ? url.slice(idx + marker.length).split(/[?#]/)[0]
        : filenameFromUrl(url)
    if (relPath) {
      const candidate = path.join(uploadsDir, relPath)
      if (existsSync(candidate)) {
        return new Uint8Array(readFileSync(candidate))
      }
      const flatCandidate = path.join(uploadsDir, path.basename(relPath))
      if (existsSync(flatCandidate)) {
        return new Uint8Array(readFileSync(flatCandidate))
      }
    }
  }

  if (fetchFn && /^https?:\/\//i.test(url)) {
    try {
      const res = await fetchFn(url)
      if (!res.ok) return null
      const buf = await res.arrayBuffer()
      return new Uint8Array(buf)
    } catch {
      return null
    }
  }
  return null
}

/**
 * Scans all attachment entities and inline `wp-content/uploads/...` URLs,
 * downloads/reads bytes via a bounded worker pool (concurrency = 10) with
 * SHA-256 deduplication, runs `sniffMedia` / `sniffVideo`, and uploads via
 * `@tanstack/cms-core` media pipeline.
 */
export async function rehostWpMedia(
  entities: ReadonlyArray<WpIrEntity>,
  options: MediaRehosterOptions = {},
): Promise<{
  assets: Array<RehostedMediaAsset>
  urlMap: Map<string, string>
  attachmentIdToUrl: Map<number, string>
}> {
  const concurrency = Math.max(1, options.concurrency ?? 10)
  const urlToAttachmentMeta = new Map<
    string,
    { wpId?: number; title?: string }
  >()
  const attachmentIdToOriginalUrl = new Map<number, string>()

  for (const entity of entities) {
    if (entity.postType === 'attachment' && entity.attachmentUrl) {
      urlToAttachmentMeta.set(entity.attachmentUrl, {
        wpId: entity.wpId,
        title: entity.title,
      })
      attachmentIdToOriginalUrl.set(entity.wpId, entity.attachmentUrl)
    }
    for (const inlineUrl of extractInlineUploadUrls(entity.rawContent)) {
      if (!urlToAttachmentMeta.has(inlineUrl)) {
        urlToAttachmentMeta.set(inlineUrl, {})
      }
    }
  }

  const allUrls = Array.from(urlToAttachmentMeta.keys())
  const assets: Array<RehostedMediaAsset> = []
  const urlMap = new Map<string, string>()
  const attachmentIdToUrl = new Map<number, string>()
  const sha256Cache = new Map<
    string,
    Promise<{
      canonicalUrl: string
      markdownUrl: string
      mime: string
      ext: string
      sizeBytes: number
      width?: number
      height?: number
    }>
  >()

  let cursor = 0
  async function worker(): Promise<void> {
    while (cursor < allUrls.length) {
      const idx = cursor++
      const originalUrl = allUrls[idx]
      if (!originalUrl) continue

      const meta = urlToAttachmentMeta.get(originalUrl)
      const bytes = options.loadMediaBytes
        ? await options.loadMediaBytes(originalUrl)
        : await defaultLoadMediaBytes(
            originalUrl,
            options.uploadsDir,
            options.fetchFn,
          )

      if (!bytes || bytes.byteLength === 0) {
        // Keep original remote URL when offline / bytes not provided
        urlMap.set(originalUrl, originalUrl)
        if (meta?.wpId) {
          attachmentIdToUrl.set(meta.wpId, originalUrl)
        }
        continue
      }

      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const existingPromise = sha256Cache.get(sha256)
      if (existingPromise) {
        const cached = await existingPromise
        urlMap.set(originalUrl, cached.markdownUrl)
        if (meta?.wpId) {
          attachmentIdToUrl.set(meta.wpId, cached.canonicalUrl)
        }
        assets.push({
          originalUrl,
          canonicalUrl: cached.canonicalUrl,
          markdownUrl: cached.markdownUrl,
          sha256,
          mime: cached.mime,
          ext: cached.ext,
          sizeBytes: cached.sizeBytes,
          ...(cached.width !== undefined ? { width: cached.width } : {}),
          ...(cached.height !== undefined ? { height: cached.height } : {}),
          deduplicated: true,
        })
        continue
      }

      const uploadPromise = (async () => {
        const sniffed = sniffVideo(bytes) ?? sniffMedia(bytes)
        if (!sniffed) {
          return {
            canonicalUrl: originalUrl,
            markdownUrl: originalUrl,
            mime: 'application/octet-stream',
            ext: 'bin',
            sizeBytes: bytes.byteLength,
          }
        }
        const dims = imageDimensions(bytes, sniffed.ext)
        const filename = filenameFromUrl(originalUrl)

        let uploadedUrl = `/api/media/${sha256.slice(0, 16)}`
        if (options.uploadMediaBytes) {
          const uploaded = await options.uploadMediaBytes(bytes, {
            filename,
            alt: meta?.title,
            hintMime: sniffed.mime,
          })
          uploadedUrl = uploaded.url
        } else {
          try {
            const { saveMedia } = await import('@tanstack/cms-core/server')
            const saved = await saveMedia(bytes, {
              filename,
              alt: meta?.title,
              hintMime: sniffed.mime,
            })
            uploadedUrl = saved.url
          } catch {
            // Fallback canonical URL when running outside an active CMS store context
            uploadedUrl = `/api/media/${sha256.slice(0, 16)}`
          }
        }

        const isVideo = sniffed.mime.startsWith('video/')
        const markdownUrl =
          isVideo && !uploadedUrl.endsWith(`.${sniffed.ext}`)
            ? `${uploadedUrl}.${sniffed.ext}`
            : uploadedUrl

        return {
          canonicalUrl: uploadedUrl,
          markdownUrl,
          mime: sniffed.mime,
          ext: sniffed.ext,
          sizeBytes: bytes.byteLength,
          ...(dims?.width !== undefined ? { width: dims.width } : {}),
          ...(dims?.height !== undefined ? { height: dims.height } : {}),
        }
      })()

      sha256Cache.set(sha256, uploadPromise)
      const result = await uploadPromise
      urlMap.set(originalUrl, result.markdownUrl)
      if (meta?.wpId) {
        attachmentIdToUrl.set(meta.wpId, result.canonicalUrl)
      }
      assets.push({
        originalUrl,
        canonicalUrl: result.canonicalUrl,
        markdownUrl: result.markdownUrl,
        sha256,
        mime: result.mime,
        ext: result.ext,
        sizeBytes: result.sizeBytes,
        ...(result.width !== undefined ? { width: result.width } : {}),
        ...(result.height !== undefined ? { height: result.height } : {}),
        deduplicated: false,
      })
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, allUrls.length)) },
    () => worker(),
  )
  await Promise.all(workers)

  return { assets, urlMap, attachmentIdToUrl }
}
