import {
  accessContext,
  publicContext,
  queryDocuments,
  queryDocumentsAs,
  readDocumentAs,
  readDocumentBySlugAs,
  systemContext,
} from '@tanstack/cms-core/server'
import type { CmsSession } from '@tanstack/cms-core'

export async function page(session: CmsSession, slug: string, id: string) {
  const { items } = await queryDocumentsAs(publicContext(), {
    collection: 'post',
    where: { featured: true },
    limit: 10,
  })
  const titles = items.map((item) => String(item.doc.title))
  const page = await queryDocumentsAs(accessContext({ session }), {
    collections: ['post'],
    sort: { field: 'title' },
    limit: 20,
    populate: true,
  })
  for (const item of page.items) console.log(item.id, item.relations)
  const total = (await queryDocuments({ collection: 'tag', limit: 5 })).total
  const count = (await queryDocumentsAs(publicContext(), { collection: 'tag' }))
    .total
  const first = (
    await queryDocumentsAs(publicContext(), { collection: 'tag', limit: 1 })
  ).items[0]?.doc
  const post = await readDocumentAs(publicContext(), 'post', id)
  await readDocumentAs(publicContext(), 'post', 'warm')
  if (!(await readDocumentAs(systemContext('audit', { mode: 'live' }), 'post', id)))
    return null
  const bySlug = await readDocumentBySlugAs(publicContext(), 'post', slug, {
    populate: true,
  })
  const bare = await readDocumentBySlugAs(publicContext(), 'post', slug)
  return { titles, total, count, first, post, bySlug, bare, pages: page.total }
}
