/**
 * Shared loaders for the public routes. Each fetches only what the page
 * renders (one document + the nav pages) instead of the whole store.
 */
import { listPublishedDocuments } from '@tanstack/cms-api/start'
import { collections } from '@tanstack/cms-core'
import type { Doc } from '@tanstack/cms-core'

/** Upper bound on pages pulled into the site nav / docs sidebar. */
const NAV_PAGE_LIMIT = 200

export async function loadNavPages(): Promise<Record<string, Doc>> {
  if (!collections().page) return {}
  const { items } = await listPublishedDocuments({
    data: { collection: 'page', limit: NAV_PAGE_LIMIT },
  })
  return Object.fromEntries(items.map((i) => [i.id, i.doc]))
}

export async function loadCollectionDocs(
  collection: string,
  limit = 100,
): Promise<Record<string, Doc>> {
  if (!collections()[collection]) return {}
  const { items } = await listPublishedDocuments({
    data: { collection, limit },
  })
  return Object.fromEntries(items.map((i) => [i.id, i.doc]))
}
