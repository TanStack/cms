/**
 * The media byte-store resolver and blob cleanup, split out so the write/review
 * paths can delete an asset's bytes (on reject or purge) without importing the
 * whole media library — `server/media.ts` would pull them back in (a cycle).
 *
 * Server-only.
 */
import { cmsLogger, getCmsConfig } from '../config'
import { createLocalMedia } from '../media/local'
import { resolveDataDir } from '../storage/node-sqlite'
import type { MediaAdapter } from '../media/types'

const defaultAdapters = new Map<string, MediaAdapter>()

/** The adapter configured via `defineCms({ media })`, or local disk. */
export function resolveMediaAdapter(): MediaAdapter {
  const configured = getCmsConfig().media
  if (configured) return configured
  const dir = `${resolveDataDir()}/uploads`
  let adapter = defaultAdapters.get(dir)
  if (!adapter) {
    adapter = createLocalMedia({ dir })
    defaultAdapters.set(dir, adapter)
  }
  return adapter
}

/**
 * Best-effort delete of an asset's bytes by `blobKey`. Called when an asset
 * document is purged, or a pending asset create is rejected — the blob would
 * otherwise be orphaned. Failures are logged, never thrown; a blob left behind
 * by a crash between the purge and this delete is swept by
 * `sweepAssetOrphans()` (see `asset-sweep.ts`).
 */
export async function deleteAssetBlob(
  blobKey: string | undefined,
): Promise<void> {
  if (!blobKey) return
  try {
    await resolveMediaAdapter().delete(blobKey)
  } catch (error) {
    cmsLogger().warn(
      '[tanstack-cms] failed to delete asset blob',
      blobKey,
      error,
    )
  }
}
