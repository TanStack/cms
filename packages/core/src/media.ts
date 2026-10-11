/**
 * `@tanstack/cms-core/media` — the media byte-store contract plus the
 * built-in local-disk adapter. S3 / R2 / MinIO live in
 * `@tanstack/cms-media-s3`.
 *
 * Isomorphic-safe: adapters can be constructed in `cms.config.ts`.
 */
export { localMedia, isSafeMediaKey } from './media/local'
export type { LocalMediaOptions } from './media/local'
export {
  sniffImage,
  sniffVideo,
  sniffMedia,
  imageDimensions,
  MIME_BY_EXT,
} from './media/sniff'
export type { SniffResult } from './media/sniff'
export type { MediaAdapter, MediaObject, MediaListEntry } from './media/types'
