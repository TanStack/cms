import {
  queryDocuments,
  readDocument,
  readDocumentBySlug,
  resolveSession,
} from '@tanstack/cms-core/server'

export async function page(request: Request, slug: string) {
  const session = await resolveSession(request)
  const posts = await queryDocuments({
    collection: 'post',
    publishedOnly: true,
    limit: 10,
  })
  const mine = await queryDocuments({
    collection: 'post',
    session,
    sort: { field: 'title' },
  })
  const staff = await queryDocuments({
    collection: 'post',
    session: session,
    publishedOnly: true,
    publicRead: true,
  })
  const found = await readDocumentBySlug('post', slug, { publishedOnly: true })
  const raw = await readDocument('post', 'one')
  return { posts, mine, staff, found, raw }
}
