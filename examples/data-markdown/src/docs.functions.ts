/**
 * Server side of the markdown example: files in `content/posts` become
 * documents via `@tanstack/cms-api/markdown`, served to the client through
 * a TanStack Start server function. TanStack DB's `queryFn` calls it —
 * no REST route hand-wiring needed.
 */
import { createServerFn } from '@tanstack/react-start'
import { join } from 'node:path'
import { loadMarkdownDir } from '@tanstack/cms-api/markdown'

type Json =
  | string
  | number
  | boolean
  | null
  | Array<Json>
  | { [k: string]: Json }

export const listMarkdownDocs = createServerFn({ method: 'GET' }).handler(
  (): Array<Record<string, Json> & { id: string; body: string }> =>
    Object.values(
      loadMarkdownDir(join(process.cwd(), 'content', 'posts')),
    ) as Array<Record<string, Json> & { id: string; body: string }>,
)
