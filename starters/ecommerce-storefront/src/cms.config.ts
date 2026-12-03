import { z } from 'zod'
import { CmsError, defineCms, defineOp } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  commitDocument,
  getAs,
  publicContext,
  systemContext,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export interface PaymentAdapter {
  charge: (input: {
    customerEmail: string
    amountCents: number
    currency: string
    paymentToken: string
  }) => Promise<{ transactionId: string; status: 'succeeded' | 'declined' }>
}

export const defaultPaymentAdapter: PaymentAdapter = {
  charge: ({ paymentToken }) => {
    if (paymentToken === 'tok_decline') {
      return Promise.resolve({ transactionId: 'tx_failed', status: 'declined' })
    }
    return Promise.resolve({
      transactionId: `tx_${paymentToken}`,
      status: 'succeeded',
    })
  },
}

export function registerEcommerceStorefrontCms(
  options: { dataDir?: string; paymentAdapter?: PaymentAdapter } = {},
) {
  const payment = options.paymentAdapter ?? defaultPaymentAdapter

  /**
   * Seam S4: Store customers (`customer:<email>`) are site actors, never CMS
   * staff. They resolve to `null` for CMS staff auth so `/content`, `/review`,
   * and `/settings` fail closed.
   */
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const actor = request.headers.get('x-actor')
      if (actor === 'staff:admin') {
        return { id: 'staff-1', name: 'Store Manager', role: 'admin' }
      }
      return null
    },
  }

  return defineCms(definition, {
    storage: createPgliteStorage,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ops: [
      defineOp({
        name: 'addToCart',
        method: 'POST',
        access: 'public',
        description: 'Add a product variant to a customer persisted cart.',
        input: z.object({
          cartId: z.string(),
          customerEmail: z.string().email(),
          variantId: z.string(),
          quantity: z.number().int().positive(),
        }),
        run: async (input) => {
          const variant = (
            await getAs(publicContext(), {
              collection: 'variant',
              id: input.variantId,
              populate: false,
            })
          )?.doc
          if (!variant || !variant.published) {
            throw new CmsError('Variant not found.', 'NOT_FOUND')
          }
          if (Number(variant.inventory ?? 0) < input.quantity) {
            throw new CmsError('Insufficient inventory.', 'BAD_REQUEST')
          }
          const existing =
            (
              await getAs(
                systemContext('storefront: carts are server-owned records'),
                {
                  collection: 'cart',
                  id: input.cartId,
                  staged: false,
                  populate: false,
                },
              )
            )?.doc ?? null
          const currentItems = existing?.itemsJson
            ? (JSON.parse(String(existing.itemsJson)) as Array<{
                variantId: string
                quantity: number
                priceCents: number
              }>)
            : []
          currentItems.push({
            variantId: input.variantId,
            quantity: input.quantity,
            priceCents: Number(variant.priceCents),
          })
          await commitDocument('cart', input.cartId, {
            customerEmail: input.customerEmail,
            itemsJson: JSON.stringify(currentItems),
            published: true,
          })
          return { cartId: input.cartId, itemCount: currentItems.length }
        },
      }),
      defineOp({
        name: 'checkoutCart',
        method: 'POST',
        access: 'public',
        description:
          'Execute native checkout over a persisted cart via the payment adapter and create an order.',
        input: z.object({
          cartId: z.string(),
          orderId: z.string(),
          paymentToken: z.string(),
        }),
        run: async (input) => {
          const cart =
            (
              await getAs(
                systemContext('storefront: carts are server-owned records'),
                {
                  collection: 'cart',
                  id: input.cartId,
                  staged: false,
                  populate: false,
                },
              )
            )?.doc ?? null
          if (!cart) {
            throw new CmsError('Cart not found.', 'NOT_FOUND')
          }
          const items = JSON.parse(String(cart.itemsJson ?? '[]')) as Array<{
            variantId: string
            quantity: number
            priceCents: number
          }>
          const totalCents = items.reduce(
            (sum, item) => sum + item.priceCents * item.quantity,
            0,
          )
          const charge = await payment.charge({
            customerEmail: String(cart.customerEmail),
            amountCents: totalCents,
            currency: 'USD',
            paymentToken: input.paymentToken,
          })
          if (charge.status !== 'succeeded') {
            throw new CmsError('Payment declined.', 'BAD_REQUEST')
          }
          await commitDocument('order', input.orderId, {
            orderNumber: `ORD-${input.orderId}`,
            customerEmail: cart.customerEmail,
            totalCents,
            transactionId: charge.transactionId,
            status: 'paid',
            published: true,
          })
          return {
            orderId: input.orderId,
            totalCents,
            transactionId: charge.transactionId,
            status: 'paid',
          }
        },
      }),
    ],
    blockTypes: [],
    auth,
  })
}
