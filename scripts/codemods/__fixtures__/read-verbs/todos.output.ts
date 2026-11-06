import { commitDocument, systemContext, getAs, listAs } from '@tanstack/cms-core/server'
import type { CmsOpContext } from '@tanstack/cms-core'

const SERVER = systemContext('orders: server-owned records')

export async function addItem(cartId: string, ctx: CmsOpContext, n: number) {
  // TODO(read-verbs): unless this context is live, get returns the working copy (staged changes overlaid), not the stored row
  const cart = (await getAs(SERVER, { collection: 'cart', id: cartId, populate: false }))?.doc ?? null
  await commitDocument('cart', cartId, { ...cart, items: [] })
  // TODO(read-verbs): list returns at most 100 items unless `limit` is set (the old verb returned every match); page with nextCursor
  // TODO(read-verbs): list items are { id, collection, doc, relations? }, without title or published
  const res = await listAs(ctx.access, {
    collection: 'order',
    where: { cartId },
    populate: false,
  })
  // TODO(read-verbs): list rejects a `limit` above 500; page with nextCursor
  // TODO(read-verbs): list items are { id, collection, doc, relations? }, without title or published
  const recent = await listAs(ctx.access, {
    collection: 'order',
    limit: n,
    populate: false,
  })
  const titles = recent.items.map((i) => i.title)
  // TODO(read-verbs): unless this context is live, get returns the working copy (staged changes overlaid), not the stored row
  // TODO(read-verbs): a locator is the slug (the id only of a document without one); if this can be the id of a slugged document, try get({ id }) first
  const product = await getAs(ctx.access, { collection: 'product', locator: decodeURIComponent(cartId), populate: false })
  return { items: res.items, titles, product }
}
