import { accessContext, cmsAs, resolveSession } from '@tanstack/cms-core/server'
import { cms } from './cms'

export async function loader(request: Request, slug: string) {
  const db = cmsAs(cms, accessContext({ session: await resolveSession(request) }))
  const post = (await db.get({ collection: 'post', id: slug })) ?? (await db.get({ collection: 'post', locator: slug }))
  const { items } = await db.list({ collection: 'post', limit: 10, populate: false })
  const author = (await db.get({ collection: 'author', id: 'a1', populate: false }))?.doc ?? null
  const editor = cmsAs(cms, accessContext({ session: null, mode: 'edit' }))
  const draft = (await editor.get({ collection: 'post', id: 'p1', staged: false, populate: false }))?.doc ?? null
  const hits = await db.search({ query: slug, limit: 5 })
  return { post, items: items.map((i) => i.doc), author, draft, hits }
}
