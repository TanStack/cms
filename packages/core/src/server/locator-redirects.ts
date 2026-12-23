/**
 * Redirects a published document gets when its URL moves: `/docs/old` →
 * `/docs/new` in the redirects collection, written in the same transaction
 * as the move. Redirects that pointed at the old URL are retargeted, so
 * chains stay one hop, and a redirect that would now loop is trashed.
 *
 * Server-only.
 */
import { createHash } from 'node:crypto'
import { getCmsConfig } from '../config'
import { isSafeRedirectTarget } from '../lib/seo'
import { documentPath, hasDocumentPath } from '../locator'
import { upgradeStoredDoc } from './content-migrations'
import type { Collection, Doc } from '../schema'
import type { StorageOps } from '../storage/types'

/** The redirects collection, when the CMS has one. */
function redirectsCollectionName(): string | null {
  const config = getCmsConfig()
  const name = config.seo?.redirectsCollection ?? 'redirect'
  return config.collections[name] ? name : null
}

/** The configured redirect collection affected by writes to this collection. */
export function redirectsCollectionFor(collectionName: string): string | null {
  const collection = getCmsConfig().collections[collectionName]
  const redirects = redirectsCollectionName()
  if (
    !collection ||
    !hasDocumentPath(collection) ||
    redirects === collectionName
  )
    return null
  return redirects
}

function urlOf(collection: Collection, doc: Doc, id: string): string | null {
  try {
    const url = documentPath(collection, doc, id)
    return url && url.startsWith('/') && !url.startsWith('//') ? url : null
  } catch {
    return null
  }
}

/**
 * The public URL `id` is published at now, read before it is rewritten:
 * `null` when it isn't published, has no URL, or the CMS keeps no redirects.
 */
export async function publishedUrlBefore(
  tx: StorageOps,
  collectionName: string,
  id: string,
): Promise<string | null> {
  const collection = getCmsConfig().collections[collectionName]
  if (!collection || !hasDocumentPath(collection)) return null
  const redirects = redirectsCollectionFor(collectionName)
  if (!redirects || redirects === collectionName) return null
  const row = await tx.getDocument(collectionName, id)
  if (!row || row.deletedAt || !row.published) return null
  return urlOf(collection, row.doc, id)
}

/** A redirect document to write, as the redirects collection stores it. */
export interface RedirectWrite {
  collection: string
  id: string
  doc: Doc
}

/**
 * The redirect writes for a document published at `from` that is now `doc`:
 * none unless it is still published, at a different URL. Retargets the
 * redirects that led to `from`, trashes any that would loop or that start at
 * the new URL, and points `from` at the new URL.
 */
export async function redirectWritesForMove(
  tx: StorageOps,
  collectionName: string,
  id: string,
  from: string,
  doc: Doc,
  now: string,
): Promise<Array<RedirectWrite>> {
  const collection = getCmsConfig().collections[collectionName]
  const redirects = redirectsCollectionFor(collectionName)
  if (!collection || !redirects) return []
  if (!doc.published || (typeof doc.deletedAt === 'string' && doc.deletedAt))
    return []
  const to = urlOf(collection, doc, id)
  if (!to || to === from || !isSafeRedirectTarget(to)) return []

  const find = async (field: 'from' | 'to', value: string) =>
    (
      await tx.queryDocuments({
        collections: [redirects],
        where: [{ field, value, scalar: true }],
      })
    ).items
  const writes = new Map<string, RedirectWrite>()
  const put = (rowId: string, next: Doc) =>
    writes.set(rowId, { collection: redirects, id: rowId, doc: next })

  for (const row of await find('to', from)) {
    const current = await upgradeStoredDoc(redirects, row.id, row.doc)
    if (current.from === to) put(row.id, { ...current, deletedAt: now })
    else put(row.id, { ...current, to })
  }
  for (const row of await find('from', to)) {
    if (!writes.has(row.id)) {
      const current = await upgradeStoredDoc(redirects, row.id, row.doc)
      put(row.id, { ...current, deletedAt: now })
    }
  }
  const [existing] = await find('from', from)
  if (existing) {
    const current =
      writes.get(existing.id)?.doc ??
      (await upgradeStoredDoc(redirects, existing.id, existing.doc))
    put(existing.id, {
      ...current,
      to,
      permanent: true,
    })
  } else {
    const hash = createHash('sha1').update(from).digest('hex').slice(0, 12)
    put(`moved-${hash}`, { from, to, permanent: true })
  }
  return [...writes.values()]
}
