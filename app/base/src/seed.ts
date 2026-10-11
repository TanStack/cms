import type { SeedStore } from '@tanstack/cms-core'
import { defaultNavigation } from './model'

export const DEMO_END_DATE = '2026-10-10'
const sales: NonNullable<SeedStore['documents']>[string] = {}
for (let day = 0; day < 35; day++) {
  const date = new Date(Date.UTC(2026, 8, 6 + day)).toISOString()
  const key = date.slice(0, 10)
  sales[`oat-${key}`] = {
    receipt: `OAT-${key}`,
    soldAt: date,
    published: true,
    items: [
      {
        product: 'oat-latte',
        quantity: day < 28 ? 100 : 140,
        unitPriceCents: 500,
      },
      { product: 'croissant', quantity: 30, unitPriceCents: 350 },
    ],
  }
  sales[`espresso-${key}`] = {
    receipt: `ESP-${key}`,
    soldAt: date,
    published: true,
    items: [
      { product: 'espresso', quantity: 80, unitPriceCents: 300 },
      { product: 'muffin', quantity: 20, unitPriceCents: 325 },
    ],
  }
}
export const seed: SeedStore = {
  documents: {
    suppliers: {
      roastery: {
        name: 'Morning Roastery',
        email: 'hello@roastery.example',
        published: true,
      },
      bakery: {
        name: 'Corner Bakery',
        email: 'hello@bakery.example',
        published: true,
      },
    },
    products: {
      beans: {
        name: 'House beans',
        category: 'beans',
        supplier: 'roastery',
        priceCents: 1800,
        published: true,
      },
      'oat-latte': {
        name: 'Oat-milk latte',
        category: 'drink',
        supplier: 'roastery',
        priceCents: 500,
        published: true,
      },
      espresso: {
        name: 'Espresso',
        category: 'drink',
        supplier: 'roastery',
        priceCents: 300,
        published: true,
      },
      croissant: {
        name: 'Croissant',
        category: 'pastry',
        supplier: 'bakery',
        priceCents: 350,
        published: true,
      },
      muffin: {
        name: 'Blueberry muffin',
        category: 'pastry',
        supplier: 'bakery',
        priceCents: 325,
        published: true,
      },
    },
    inventory: {
      'house-beans': {
        name: 'House beans — October roast',
        product: 'beans',
        quantity: 2,
        unit: 'kg',
        roastDate: '2026-10-05',
        reorderThreshold: 5,
        published: true,
      },
      croissants: {
        name: 'Croissants',
        product: 'croissant',
        quantity: 40,
        unit: 'each',
        roastDate: '',
        reorderThreshold: 10,
        published: true,
      },
    },
    sales,
    shop: {
      settings: {
        name: 'Morning Cup',
        pairingsEnabled: true,
        onboardingComplete: false,
        navigation: defaultNavigation,
        published: true,
      },
    },
    page: {
      welcome: {
        title: 'Welcome to Morning Cup',
        body: 'Track inventory, suppliers, and sales. Ask the agent for a trends report, or edit your records in Content.',
        published: true,
      },
    },
  },
}
