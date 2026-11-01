/**
 * The built-in `asset` collection: media as a first-class document.
 *
 * An asset is a normal document (in the `documents` table) whose bytes live in
 * the configured `MediaAdapter`, referenced by `blobKey`. Because it is a real
 * collection it inherits revisions, trash/restore, audit, access, review, and
 * query/search for free — see `DESIGN-assets-as-collection.md`.
 *
 * This module is client-safe (plain data + helpers). The byte lifecycle, the
 * `/api/media/<id>` resolver, and the governed upload path live server-side in
 * `server/media.ts`.
 */
import {
  DEFAULT_ASSET_COLLECTION,
  assetCollectionName,
  defineCollection,
  relationTarget,
} from './schema'
import type { AssetMediaKind, Collection, Field } from './schema'
import type { CmsAssetsConfig } from './config'

export {
  DEFAULT_ASSET_COLLECTION,
  assetCollectionName,
  isRelationField,
  relationTarget,
} from './schema'
export type { CmsAssetsConfig } from './config'

/** The asset media kinds, matching `AssetDoc.kind`. */
export const ASSET_MEDIA_KINDS: ReadonlyArray<AssetMediaKind> = [
  'image',
  'video',
  'audio',
  'doc',
  'file',
]

/**
 * The stored shape of an asset document. `blobKey` points at the bytes in the
 * `MediaAdapter`; the rest is the descriptive metadata the old `media` row
 * carried, plus the image-only `width`/`height`/`focalPoint`.
 */
export interface AssetDoc {
  kind: AssetMediaKind
  /** Key into the `MediaAdapter` where the bytes live (e.g. `<id>.png`). */
  blobKey: string
  filename: string
  mime: string
  sizeBytes: number
  alt?: string
  caption?: string
  credit?: string
  description?: string
  tags?: Array<string>
  // image-only specialization
  width?: number
  height?: number
  /** Normalized focal point (0..1). Modeled now; honored by transforms in phase 3. */
  focalPoint?: { x: number; y: number }
}

/** The field list of the asset collection. */
function assetFields(): Array<Field> {
  return [
    { name: 'filename', label: 'Filename', type: 'text', required: true },
    {
      name: 'kind',
      label: 'Kind',
      type: 'select',
      options: ASSET_MEDIA_KINDS.map((k) => k),
      required: true,
    },
    { name: 'blobKey', label: 'Blob key', type: 'text', required: true },
    { name: 'mime', label: 'MIME type', type: 'text', required: true },
    {
      name: 'sizeBytes',
      label: 'Size (bytes)',
      type: 'number',
      required: true,
    },
    { name: 'alt', label: 'Alt text', type: 'text', required: false },
    { name: 'caption', label: 'Caption', type: 'textarea', required: false },
    { name: 'credit', label: 'Credit', type: 'text', required: false },
    {
      name: 'description',
      label: 'Description',
      type: 'textarea',
      required: false,
    },
    { name: 'tags', label: 'Tags', type: 'multiselect', required: false },
    { name: 'width', label: 'Width', type: 'number', required: false },
    { name: 'height', label: 'Height', type: 'number', required: false },
    { name: 'focalPoint', label: 'Focal point', type: 'json', required: false },
  ]
}

/**
 * Build the built-in asset collection. System-managed: hidden from the normal
 * collection list / "New document" menu (it backs the media library) but a
 * fully governed document collection otherwise.
 */
export function buildAssetCollection(config?: CmsAssetsConfig): Collection {
  const name = config?.collection || DEFAULT_ASSET_COLLECTION
  return defineCollection({
    name,
    label: config?.label ?? 'Assets',
    titleField: 'filename',
    system: true,
    search: { fields: ['filename', 'alt', 'caption', 'description', 'tags'] },
    admin: {
      columns: ['kind', 'mime', 'sizeBytes'],
      defaultSort: { field: 'updatedAt', dir: 'desc' },
    },
    fields: assetFields(),
  })
}

/** Options for the `asset` field helper. */
export interface AssetFieldOptions {
  name: string
  label: string
  /** Store an array of asset ids instead of a single id. */
  many?: boolean
  required?: boolean
  /** Narrow the picker (and, in the UI, uploads) to these kinds. */
  kinds?: ReadonlyArray<AssetMediaKind>
  description?: string
  /** Create a database index for fast filtering/sorting on this field. */
  index?: boolean
}

/**
 * A strongly-typed `asset` field: a specialization of `relation` that targets
 * the asset collection and stores the asset id (or ids for `many`). `kinds`
 * narrows the picker to specific asset classes (e.g. `['image']`). The target
 * collection is resolved from `defineCms({ assets: { collection } })`.
 *
 * ```ts
 * fields: [assetField({ name: 'hero', label: 'Hero', kinds: ['image'] })]
 * ```
 */
export function assetField(options: AssetFieldOptions): Field {
  return {
    name: options.name,
    label: options.label,
    type: 'asset',
    ...(options.many ? { many: true } : {}),
    ...(options.required !== undefined ? { required: options.required } : {}),
    ...(options.kinds ? { kinds: [...options.kinds] } : {}),
    ...(options.description ? { description: options.description } : {}),
    ...(options.index ? { index: options.index } : {}),
  }
}

/**
 * Whether a field references the asset collection: an `asset` field, or a
 * plain `relation` already pointed at the asset collection. An `image` field
 * is NOT an asset reference — it stores a URL string, not an asset id.
 */
export function isAssetField(field: Field): boolean {
  if (field.type === 'asset') return true
  return relationTarget(field) === assetCollectionName()
}
