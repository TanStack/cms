/**
 * Mocked microservices. Each stands in for a real backend system owned by
 * another team: the PIM (product attributes), the pricing service
 * (per-region prices), the inventory service (per-region stock). In a real
 * deployment these server functions would call those services; the client
 * code below would not change.
 */
import { createServerFn } from '@tanstack/react-start'

export interface PimProduct {
  id: string
  sku: string
  brand: string
  category: string
}

export interface Price {
  productId: string
  region: string
  amount: number
  currency: string
}

export interface Inventory {
  productId: string
  region: string
  stock: number
}

const pim: Array<PimProduct> = [
  { id: 'acme-anvil', sku: 'ACM-001', brand: 'Acme', category: 'hardware' },
  { id: 'rocket-skates', sku: 'ACM-002', brand: 'Acme', category: 'sport' },
  { id: 'invisible-paint', sku: 'ACM-003', brand: 'Acme', category: 'paint' },
]

const prices: Array<Price> = [
  { productId: 'acme-anvil', region: 'US', amount: 49.99, currency: 'USD' },
  { productId: 'acme-anvil', region: 'EU', amount: 54.99, currency: 'EUR' },
  { productId: 'acme-anvil', region: 'UK', amount: 44.99, currency: 'GBP' },
  { productId: 'rocket-skates', region: 'US', amount: 129.5, currency: 'USD' },
  { productId: 'rocket-skates', region: 'EU', amount: 139.0, currency: 'EUR' },
  { productId: 'rocket-skates', region: 'UK', amount: 119.0, currency: 'GBP' },
  {
    productId: 'invisible-paint',
    region: 'US',
    amount: 19.99,
    currency: 'USD',
  },
  {
    productId: 'invisible-paint',
    region: 'EU',
    amount: 21.99,
    currency: 'EUR',
  },
  {
    productId: 'invisible-paint',
    region: 'UK',
    amount: 17.99,
    currency: 'GBP',
  },
]

const inventory: Array<Inventory> = [
  { productId: 'acme-anvil', region: 'US', stock: 12 },
  { productId: 'acme-anvil', region: 'EU', stock: 7 },
  { productId: 'acme-anvil', region: 'UK', stock: 3 },
  { productId: 'rocket-skates', region: 'US', stock: 0 },
  { productId: 'rocket-skates', region: 'EU', stock: 5 },
  { productId: 'rocket-skates', region: 'UK', stock: 2 },
  { productId: 'invisible-paint', region: 'US', stock: 34 },
  { productId: 'invisible-paint', region: 'EU', stock: 21 },
  { productId: 'invisible-paint', region: 'UK', stock: 13 },
]

export const listPimProducts = createServerFn({ method: 'GET' }).handler(
  () => pim,
)
export const listPrices = createServerFn({ method: 'GET' }).handler(
  () => prices,
)
export const listInventory = createServerFn({ method: 'GET' }).handler(
  () => inventory,
)
