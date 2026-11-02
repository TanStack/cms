/**
 * data-sqlite: the "dynamic db" rung. A plain CMS app — one `product`
 * collection in SQLite — with the storefront reading and writing through
 * TanStack DB live queries (`@tanstack/cms-client/db`) instead of the
 * admin UI. Same collection, two editors.
 */
import { defineCms, defineCollection } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import type { SeedStore } from '@tanstack/cms-core'

const collections = {
  product: defineCollection({
    name: 'product',
    label: 'Products',
    titleField: 'name',
    fields: [
      { name: 'name', label: 'Name', type: 'text' },
      { name: 'price', label: 'Price (USD)', type: 'number' },
      { name: 'stock', label: 'Stock', type: 'number' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
}

const seed: SeedStore = {
  documents: {
    product: {
      'acme-anvil': {
        name: 'Acme Anvil',
        price: 49.99,
        stock: 12,
        published: true,
      },
      'rocket-skates': {
        name: 'Rocket Skates',
        price: 129.5,
        stock: 0,
        published: true,
      },
      'invisible-paint': {
        name: 'Invisible Paint',
        price: 19.99,
        stock: 34,
        published: false,
      },
    },
  },
}

export const cms = defineCms({
  collections,
  blockTypes: [],
  seed,
  auth: createMockAuth(),
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
