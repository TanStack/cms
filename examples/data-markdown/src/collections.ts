/**
 * The markdown collection: a TanStack DB collection whose rows come from
 * markdown files. `queryFn` runs on the server (via server function);
 * everything downstream — filtering, detail lookup — is a live query.
 */
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { queryCollectionOptions } from '@tanstack/query-db-collection'
import { listMarkdownDocs } from './docs.functions'

export const queryClient = new QueryClient()

export interface MarkdownRow {
  id: string
  body: string
  title?: unknown
  date?: unknown
  tags?: unknown
  published?: unknown
  [key: string]: unknown
}

export const docsCollection = createCollection(
  queryCollectionOptions({
    queryKey: ['markdown-docs'],
    queryFn: () => listMarkdownDocs() as Promise<Array<MarkdownRow>>,
    queryClient,
    getKey: (item) => item.id,
  }),
)
