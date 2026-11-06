import { findDocumentBySlugAs, publicContext, readDocumentAs, searchAs } from '@tanstack/cms-core/server'

export async function search(slug: string, options: { collection: string }) {
  const many = await searchAs(publicContext(), {
    collections: ['post', 'page'],
    limit: 10,
  })
  const text = await searchAs(publicContext(), {
    collection: 'post',
    query: 'hello',
    limit: 10,
  })
  const big = await searchAs(publicContext(), {
    collection: 'post',
    limit: 1000,
  })
  const byRef = await searchAs(publicContext(), options)
  const clauses = await searchAs(publicContext(), {
    collection: 'post',
    where: [{ field: 'rank', op: 'gt', value: 1 }],
  })
  const ranked = await searchAs(publicContext(), { textQuery: slug, relevance: true })
  const trashed = await readDocumentAs(publicContext(), 'post', 'p1', {
    includeDeleted: true,
  })
  const pending = readDocumentAs(publicContext(), 'post', 'p1')
  const found = await findDocumentBySlugAs(publicContext(), slug, {
    preferred: ['page'],
  })
  return { many, text, big, byRef, clauses, ranked, trashed, pending, found }
}
