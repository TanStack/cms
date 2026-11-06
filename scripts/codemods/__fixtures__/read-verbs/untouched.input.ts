import {
  findDocumentBySlugAs,
  publicContext,
  queryDocumentsAs,
  readDocumentAs,
} from '@tanstack/cms-core/server'

export async function search(slug: string, options: { collection: string }) {
  const many = await queryDocumentsAs(publicContext(), {
    collections: ['post', 'page'],
    limit: 10,
  })
  const text = await queryDocumentsAs(publicContext(), {
    collection: 'post',
    query: 'hello',
    limit: 10,
  })
  const big = await queryDocumentsAs(publicContext(), {
    collection: 'post',
    limit: 1000,
  })
  const byRef = await queryDocumentsAs(publicContext(), options)
  const trashed = await readDocumentAs(publicContext(), 'post', 'p1', {
    includeDeleted: true,
  })
  const pending = readDocumentAs(publicContext(), 'post', 'p1')
  const found = await findDocumentBySlugAs(publicContext(), slug, {
    preferred: ['page'],
  })
  return { many, text, big, byRef, trashed, pending, found }
}
