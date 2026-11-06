import { queryDocuments } from '@tanstack/cms-client'
import type { StorageOps } from '@tanstack/cms-core/storage'

export async function run(storage: StorageOps) {
  await storage.queryDocuments({ collections: ['post'] })
  return queryDocuments({ collection: 'post', publishedOnly: true })
}
