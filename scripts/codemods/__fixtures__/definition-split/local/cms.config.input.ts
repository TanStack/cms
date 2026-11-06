import { defineCms } from '@tanstack/cms-core'
import type { Collection } from '@tanstack/cms-core'

export function registerTablesCms(options: { tables: Array<Collection> }) {
  return defineCms({
    collections: options.tables,
    blockTypes: [],
  })
}
