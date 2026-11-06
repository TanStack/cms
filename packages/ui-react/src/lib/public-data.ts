/**
 * Shared loaders for the public routes. Each fetches only what the page
 * renders (one document + the nav pages) instead of the whole store.
 */
import { get, list } from '@tanstack/cms-api/start'
import { collections, documentPath } from '@tanstack/cms-core'
import type { Doc, DocPage } from '@tanstack/cms-core'

/** Upper bound on pages pulled into the site nav / docs sidebar. */
const NAV_PAGE_LIMIT = 200

export async function loadNavPages(): Promise<Record<string, Doc>> {
  if (!collections().page) return {}
  const { items } = await list({
    data: { collection: 'page', limit: NAV_PAGE_LIMIT, populate: false },
  })
  return Object.fromEntries(items.map((i) => [i.id, i.doc]))
}

/** A public route's document in `collection`: by id, else by locator. */
export async function loadRouteDocument(collection: string, key: string) {
  if (!collections()[collection]) return null
  return (
    (await get({ data: { collection, id: key, populate: false } })) ??
    (await get({ data: { collection, locator: key, populate: false } }))
  )
}

export async function loadCollectionDocs(
  collection: string,
  limit = 100,
): Promise<Record<string, Doc>> {
  if (!collections()[collection]) return {}
  const { items } = await list({
    data: { collection, limit, populate: false },
  })
  return Object.fromEntries(items.map((i) => [i.id, i.doc]))
}

/**
 * A `page` document's public URL: its locator URL when the collection has a
 * `publicPrefix`, otherwise the starter site's `/p/{id}`.
 */
export function pageHref(id: string, doc: Doc): string {
  const page = collections().page
  const located =
    page?.publicPrefix === undefined ? null : documentPath(page, doc, id)
  return located ?? `/p/${id}`
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** `page` documents as docs-sidebar entries. */
export function docPagesOf(pages: Record<string, Doc>): Array<DocPage> {
  return Object.entries(pages).map(([id, d]) => ({
    id,
    title: str(d.title) || id,
    slug: str(d.slug) || `/${id}`,
    sidebarLabel: str(d.sidebarLabel),
    sidebarOrder: typeof d.sidebarOrder === 'number' ? d.sidebarOrder : 0,
    published: Boolean(d.published),
    href: pageHref(id, d),
  }))
}

/** Top-nav entries: published pages, minus the docs home (slug `/`). */
export function pageNavOf(
  pages: Record<string, Doc>,
): Array<{ id: string; label: string; href: string }> {
  return docPagesOf(pages)
    .filter((p) => p.published && p.slug !== '/')
    .sort((a, b) => a.sidebarOrder - b.sidebarOrder)
    .map((p) => ({
      id: p.id,
      label: p.sidebarLabel || p.title,
      href: p.href ?? `/p/${p.id}`,
    }))
}
