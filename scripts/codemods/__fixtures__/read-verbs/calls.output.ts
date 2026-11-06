import { accessContext, publicContext, systemContext, listAs, getAs } from '@tanstack/cms-core/server'
import type { CmsSession } from '@tanstack/cms-core'

export async function page(session: CmsSession, slug: string, id: string) {
  const { items } = await listAs(publicContext(), {
    collection: 'post',
    where: { featured: true },
    limit: 10,
    populate: false,
  })
  const titles = items.map((item) => String(item.doc.title))
  const page = await listAs(accessContext({ session }), {
    collection: 'post',
    sort: { field: 'title' },
    limit: 20,
    populate: true,
  })
  for (const item of page.items) console.log(item.id, item.relations)
  const total = (await listAs(publicContext(), { collection: 'tag', limit: 5, populate: false })).total
  const count = (await listAs(publicContext(), { collection: 'tag', populate: false }))
    .total
  const first = (
    await listAs(publicContext(), { collection: 'tag', limit: 1, populate: false })
  ).items[0]?.doc
  const post = (await getAs(publicContext(), { collection: 'post', id, populate: false }))?.doc ?? null
  await getAs(publicContext(), { collection: 'post', id: 'warm', populate: false })
  if (!((await getAs(systemContext('audit', { mode: 'live' }), { collection: 'post', id, populate: false }))?.doc ?? null))
    return null
  const bySlug = (await getAs(publicContext(), { collection: 'post', id: slug })) ?? (await getAs(publicContext(), { collection: 'post', locator: slug }))
  const bare = (await getAs(publicContext(), { collection: 'post', id: slug, populate: false })) ?? (await getAs(publicContext(), { collection: 'post', locator: slug, populate: false }))
  return { titles, total, count, first, post, bySlug, bare, pages: page.total }
}
