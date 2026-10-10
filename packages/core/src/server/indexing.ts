/**
 * Computes the denormalized `DocumentIndex` columns for a document from the
 * registered collection config. Every write path goes through this so the
 * storage backend's filter/sort/search columns can never drift from the JSON.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'
import { getSlugField } from '../schema'
import type { Doc } from '../schema'
import type { DocumentIndex } from '../storage/types'

export function denormalize(
  collectionName: string,
  id: string,
  doc: Doc,
): DocumentIndex {
  const collection = getCmsConfig().collections[collectionName]
  const titleField = collection?.titleField ?? 'title'
  const slugField =
    (collection ? getSlugField(collection) : undefined) ?? 'slug'
  const raw = doc as Record<string, unknown>
  const rawSlug = raw[slugField] ?? raw.slug
  const slug = typeof rawSlug === 'string' ? rawSlug.replace(/^\/+/, '') : ''
  const publishAt = raw.publishAt
  const unpublishAt = raw.unpublishAt
  const deletedAt = raw.deletedAt
  return {
    published: Boolean(raw.published),
    locale: typeof doc.locale === 'string' && doc.locale ? doc.locale : 'en',
    slug: slug || null,
    title: String(raw[titleField] ?? id),
    publishAt: typeof publishAt === 'string' && publishAt ? publishAt : null,
    unpublishAt:
      typeof unpublishAt === 'string' && unpublishAt ? unpublishAt : null,
    deletedAt: typeof deletedAt === 'string' && deletedAt ? deletedAt : null,
  }
}
