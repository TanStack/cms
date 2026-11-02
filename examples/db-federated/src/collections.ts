/**
 * One collection per source. The three microservices are plain query
 * collections over server functions; the CMS copy collection uses the
 * shared `@tanstack/cms-client/db` binding (live, writable).
 */
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { queryCollectionOptions } from '@tanstack/query-db-collection'
import { createCmsClient } from '@tanstack/cms-client'
import { createCmsCollectionOptions } from '@tanstack/cms-client/db'
import {
  listPimProducts,
  listPrices,
  listInventory,
} from './services.functions'

export const queryClient = new QueryClient()
const cms = createCmsClient({ baseUrl: '' })

export const pimCollection = createCollection(
  queryCollectionOptions({
    queryKey: ['pim'],
    queryFn: () => listPimProducts(),
    queryClient,
    getKey: (item) => item.id,
  }),
)

export const pricesCollection = createCollection(
  queryCollectionOptions({
    queryKey: ['prices'],
    queryFn: () => listPrices(),
    queryClient,
    getKey: (item) => `${item.productId}:${item.region}`,
  }),
)

export const inventoryCollection = createCollection(
  queryCollectionOptions({
    queryKey: ['inventory'],
    queryFn: () => listInventory(),
    queryClient,
    getKey: (item) => `${item.productId}:${item.region}`,
  }),
)

export interface CopyRow {
  productId: string
  locale: string
  title: string
  description: string
}

export const copyCollection = createCollection(
  createCmsCollectionOptions<CopyRow>(cms, queryClient, 'productCopy', {
    live: true,
    refetchInterval: 4000,
  }),
)
