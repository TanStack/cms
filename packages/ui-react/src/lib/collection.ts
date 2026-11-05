import { collections } from '@tanstack/cms-core'
import type { Collection } from '@tanstack/cms-core'

/**
 * The registered collection a primitive's `collection` name refers to. Every
 * primitive takes the collection by name, as the read and op APIs do.
 */
export function requireCollection(name: string): Collection {
  const collection = collections()[name]
  if (!collection) throw new Error(`Unknown collection: "${name}"`)
  return collection
}
