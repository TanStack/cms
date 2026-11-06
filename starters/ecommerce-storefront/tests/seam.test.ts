import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  closeStore,
  commitDocument,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { registerEcommerceStorefrontCms } from '../src/cms.config'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-ecommerce-storefront — Class #8 (Seam S1, S4, S5, S6) acceptance suite', () => {
  it('exercises products, variants, persisted cart, customer != staff auth (S4), and native checkout order creation', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-ecommerce-'))
    dirs.push(dataDir)
    registerEcommerceStorefrontCms({ dataDir })
    const handler = createCmsApiHandler()

    // Seed product & variant
    await commitDocument('product', 'prod-kettle', {
      title: 'Gooseneck Pour-Over Kettle',
      slug: 'gooseneck-kettle',
      description: 'Precision temperature-controlled kettle.',
      published: true,
    })
    await commitDocument('variant', 'var-matte-black', {
      sku: 'KETTLE-BLK',
      product: 'prod-kettle',
      priceCents: 8500,
      currency: 'USD',
      inventory: 5,
      published: true,
    })

    // S4: Customer token fails closed against staff admin endpoints
    const customerAdminAttempt = await handler(
      new Request('http://localhost/api/cms/v1/ops/save', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-actor': 'customer:buyer@example.com',
        },
        body: JSON.stringify({
          collection: 'variant',
          id: 'var-matte-black',
          doc: { sku: 'KETTLE-BLK', priceCents: 1 },
          publish: true,
        }),
      }),
    )
    expect(customerAdminAttempt.status).toBe(401)

    // Customer adds 2 units to persisted cart
    const cartRes = (await invokeAnyOp(
      'addToCart',
      {
        cartId: 'cart-buyer-1',
        customerEmail: 'buyer@example.com',
        variantId: 'var-matte-black',
        quantity: 2,
      },
      { request: new Request('http://localhost') },
    )) as { cartId: string; itemCount: number }
    expect(cartRes.itemCount).toBe(1)

    // Declined payment fails before order creation
    await expect(
      invokeAnyOp(
        'checkoutCart',
        {
          cartId: 'cart-buyer-1',
          orderId: '1001',
          paymentToken: 'tok_decline',
        },
        { request: new Request('http://localhost') },
      ),
    ).rejects.toThrow(/Payment declined/)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'order',
          id: '1001',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()

    // Valid checkout charges payment adapter and commits order
    const orderRes = (await invokeAnyOp(
      'checkoutCart',
      {
        cartId: 'cart-buyer-1',
        orderId: '1001',
        paymentToken: 'visa_4242',
      },
      { request: new Request('http://localhost') },
    )) as { totalCents: number; transactionId: string; status: string }
    expect(orderRes.totalCents).toBe(17000)
    expect(orderRes.transactionId).toBe('tx_visa_4242')
    expect(orderRes.status).toBe('paid')
  })
})
