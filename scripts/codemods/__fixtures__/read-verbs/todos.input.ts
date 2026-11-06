import {
  commitDocument,
  queryDocumentsAs,
  readDocumentAs,
  readDocumentBySlugAs,
  systemContext,
} from '@tanstack/cms-core/server'
import type { CmsOpContext } from '@tanstack/cms-core'

const SERVER = systemContext('orders: server-owned records')

export async function addItem(cartId: string, ctx: CmsOpContext, n: number) {
  const cart = await readDocumentAs(SERVER, 'cart', cartId)
  await commitDocument('cart', cartId, { ...cart, items: [] })
  const res = await queryDocumentsAs(ctx.access, {
    collection: 'order',
    where: { cartId },
  })
  const recent = await queryDocumentsAs(ctx.access, {
    collection: 'order',
    limit: n,
  })
  const titles = recent.items.map((i) => i.title)
  const product = await readDocumentBySlugAs(
    ctx.access,
    'product',
    decodeURIComponent(cartId),
  )
  return { items: res.items, titles, product }
}
