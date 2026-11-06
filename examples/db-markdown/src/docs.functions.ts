/**
 * Server side of the markdown example: files in `content/posts` become a
 * read-only CMS collection via `createMarkdownStorage()`, served to the client
 * through a TanStack Start server function.
 */
import { createServerFn } from '@tanstack/react-start'
import { publicContext, queryDocumentsAs } from '@tanstack/cms-core/server'
import './cms.config'

type Json =
  | string
  | number
  | boolean
  | null
  | Array<Json>
  | { [k: string]: Json }

export const listMarkdownDocs = createServerFn({ method: 'GET' }).handler(
  async (): Promise<
    Array<Record<string, Json> & { id: string; body: string }>
  > => {
    const { items } = await queryDocumentsAs(publicContext(), {
      collection: 'post',
    })
    return items.map((item) => ({
      ...(item.doc as Record<string, Json>),
      id: item.id,
      body: String(item.doc.body ?? ''),
    }))
  },
)
