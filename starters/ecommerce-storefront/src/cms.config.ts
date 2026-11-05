import { z } from 'zod'
import {
  CmsError,
  defineCms,
  defineCollection,
  defineOp,
} from '@tanstack/cms-core'
import { commitDocument, readDocument } from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'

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

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: [
      defineCollection({
        name: 'product',
        label: 'Products',
        titleField: 'title',
        summaryField: 'description',
        fields: [
          {
            name: 'title',
            label: 'Product Title',
            type: 'text',
            required: true,
          },
          { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
          { name: 'description', label: 'Description', type: 'textarea' },
        ],
      }),
      defineCollection({
        name: 'variant',
        label: 'Product Variants',
        titleField: 'sku',
        fields: [
          { name: 'sku', label: 'SKU', type: 'text', required: true },
          {
            name: 'product',
            label: 'Product',
            type: 'relation',
            collection: 'product',
          },
          {
            name: 'priceCents',
            label: 'Price (cents)',
            type: 'number',
            required: true,
          },
          {
            name: 'currency',
            label: 'Currency',
            type: 'select',
            options: ['USD', 'EUR'],
            defaultValue: 'USD',
          },
          {
            name: 'inventory',
            label: 'Inventory Count',
            type: 'number',
            defaultValue: 0,
          },
        ],
      }),
      defineCollection({
        name: 'cart',
        label: 'Persisted Carts',
        titleField: 'customerEmail',
        fields: [
          {
            name: 'customerEmail',
            label: 'Customer Email',
            type: 'email',
            required: true,
          },
          { name: 'itemsJson', label: 'Cart Items JSON', type: 'textarea' },
        ],
      }),
      defineCollection({
        name: 'order',
        label: 'Orders',
        titleField: 'orderNumber',
        fields: [
          {
            name: 'orderNumber',
            label: 'Order Number',
            type: 'text',
            required: true,
          },
          {
            name: 'customerEmail',
            label: 'Customer Email',
            type: 'email',
            required: true,
          },
          {
            name: 'totalCents',
            label: 'Total (cents)',
            type: 'number',
            required: true,
          },
          {
            name: 'transactionId',
            label: 'Payment Transaction ID',
            type: 'text',
            required: true,
          },
          {
            name: 'status',
            label: 'Order Status',
            type: 'select',
            options: ['paid', 'cancelled'],
            defaultValue: 'paid',
          },
        ],
      }),
    ],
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
          const variant = await readDocument('variant', input.variantId)
          if (!variant || !variant.published) {
            throw new CmsError('Variant not found.', 'NOT_FOUND')
          }
          if (Number(variant.inventory ?? 0) < input.quantity) {
            throw new CmsError('Insufficient inventory.', 'BAD_REQUEST')
          }
          const existing = await readDocument('cart', input.cartId)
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
          const cart = await readDocument('cart', input.cartId)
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
