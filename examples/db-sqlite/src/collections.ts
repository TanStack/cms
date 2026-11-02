/**
 * The CMS `product` collection as a live TanStack DB collection.
 * Reads go through the CMS HTTP API; writes (insert/update/delete) go
 * through the CMS operations, so validation and revisions keep working.
 */
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { createCmsClient } from '@tanstack/cms-client'
import { createCmsCollectionOptions } from '@tanstack/cms-client/db'

export const queryClient = new QueryClient()

const cms = createCmsClient({ baseUrl: '' })

export interface ProductRow {
  name: string
  price: number
  stock: number
  published: boolean
}

export const productsCollection = createCollection(
  createCmsCollectionOptions<ProductRow>(cms, queryClient, 'product', {
    getKey: (row) => String(row.id),
    live: true,
    refetchInterval: 4000,
  }),
)
