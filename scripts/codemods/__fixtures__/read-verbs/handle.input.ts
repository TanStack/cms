import { accessContext, cmsAs, resolveSession } from '@tanstack/cms-core/server'
import { cms } from './cms'

export async function loader(request: Request, slug: string) {
  const db = cmsAs(cms, accessContext({ session: await resolveSession(request) }))
  const post = await db.readDocumentBySlug('post', slug, { populate: true })
  const { items } = await db.queryDocuments({ collection: 'post', limit: 10 })
  const author = await db.readDocument('author', 'a1')
  const editor = cmsAs(cms, accessContext({ session: null, mode: 'edit' }))
  const draft = await editor.readDocument('post', 'p1')
  const hits = await db.queryDocuments({ query: slug, limit: 5 })
  return { post, items: items.map((i) => i.doc), author, draft, hits }
}
