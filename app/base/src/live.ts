import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { createCmsClient } from '@tanstack/cms-client'
import { createCmsCollectionOptions } from '@tanstack/cms-client/db'

const queryClient = new QueryClient()
const client = createCmsClient({ baseUrl: '' })
function makeCollection(name: string) {
  return createCollection(
    createCmsCollectionOptions<Record<string, unknown>>(
      client,
      queryClient,
      name,
      { live: true, refetchInterval: 4000, readOnly: true },
    ),
  )
}
const cache = new Map<string, ReturnType<typeof makeCollection>>()
export function liveCollection(name: string) {
  let collection = cache.get(name)
  if (!collection) {
    collection = makeCollection(name)
    cache.set(name, collection)
  }
  return collection
}
