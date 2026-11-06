/**
 * Server side of the markdown example: files in `content/posts` become a
 * read-only CMS collection via `createMarkdownStorage()`, served to the client
 * through a TanStack Start server function.
 */
import { createServerFn } from '@tanstack/react-start'
import { listAs, publicContext } from '@tanstack/cms-core/server'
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
    const docs: Array<Record<string, Json> & { id: string; body: string }> = []
    let cursor: string | undefined
    do {
      const page = await listAs(publicContext(), {
        collection: 'post',
        limit: 500,
        cursor,
      })
      for (const item of page.items) {
        docs.push({
          ...(item.doc as Record<string, Json>),
          id: item.id,
          body: String(item.doc.body ?? ''),
        })
      }
      cursor = page.nextCursor
    } while (cursor)
    return docs
  },
)
