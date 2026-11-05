/**
 * `@tanstack/cms-core/media` — the media byte-store contract plus the
 * built-in local-disk adapter. S3 / R2 / MinIO live in
 * `@tanstack/cms-media-s3`.
 *
 * Isomorphic-safe: adapters can be constructed in `cms.config.ts`.
 */
export { createLocalMedia, localMedia, isSafeMediaKey } from './media/local'
export type { LocalMediaOptions } from './media/local'
export {
  sniffImage,
  sniffVideo,
  sniffNonImage,
  sniffMedia,
  imageDimensions,
  kindForExt,
  MIME_BY_EXT,
  NON_IMAGE_MIME_BY_EXT,
  DEFAULT_ACCEPT_EXTS,
} from './media/sniff'
export type { SniffResult, MediaSniffResult, MediaKind } from './media/sniff'
export type { MediaAdapter, MediaObject, MediaListEntry } from './media/types'
