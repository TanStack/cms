import { resolveSession, accessContext, publicContext, systemContext, queryDocumentsAs, readDocumentBySlugAs, readDocumentAs } from '@tanstack/cms-core/server'

export async function page(request: Request, slug: string) {
  const session = await resolveSession(request)
  const posts = await queryDocumentsAs(publicContext(), { collection: 'post', limit: 10 })
  const mine = await queryDocumentsAs(accessContext({ session, mode: 'edit' }), { collection: 'post', sort: { field: 'title' } })
  const staff = await queryDocumentsAs(accessContext({ session, publicRead: true }), { collection: 'post' })
  const found = await readDocumentBySlugAs(publicContext(), 'post', slug)
  const raw = await readDocumentAs(systemContext('access-context codemod: was an unscoped read'), 'post', 'one')
  return { posts, mine, staff, found, raw }
}
