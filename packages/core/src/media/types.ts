/**
 * The media byte-store contract. Metadata (filename, mime, dimensions, alt)
 * lives in the `StorageAdapter`'s media table; a `MediaAdapter` only stores
 * and returns bytes by key. Documents always store the portable
 * `/api/media/<id>` URL, so switching adapters never rewrites content.
 */

export interface MediaObject {
  bytes: Uint8Array
  contentType?: string
}

export interface MediaListEntry {
  key: string
  size: number
  lastModified?: Date
}

export interface MediaAdapter {
  /**
   * The media-contract version this adapter implements. Versions the adapter
   * contract itself so the engine can detect and reject adapters built against
   * an incompatible contract. Always `1` today.
   */
  readonly version: 1
  /** Human-readable backend name, e.g. `local` or `s3`. */
  readonly name: string
  put: (
    key: string,
    bytes: Uint8Array,
    options: { contentType: string },
  ) => Promise<void>
  get: (key: string) => Promise<MediaObject | null>
  delete: (key: string) => Promise<void>
  /** Enumerate stored objects (legacy import, backups). Optional. */
  list?: () => AsyncIterable<MediaListEntry>
  /**
   * Direct (CDN / public-bucket) URL for a key. When it returns a URL,
   * `/api/media/<id>` redirects there instead of proxying the bytes.
   */
  publicUrl?: (key: string) => string | null
}
