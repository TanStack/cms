/**
 * `@tanstack/cms-api` markdown source — static markdown files marshalled
 * into typed documents, plus re-exports of `markdownStorage()` from
 * `@tanstack/cms-core/storage`.
 *
 * A directory of `.md` files with YAML frontmatter becomes a document map:
 *
 * ```md
 * ---
 * title: Hello world
 * date: 2026-10-01
 * tags: [intro, meta]
 * published: true
 * ---
 *
 * Body goes here.
 * ```
 *
 * ```ts
 * import { loadMarkdownDir, markdownStorage } from '@tanstack/cms-api/markdown'
 *
 * const docs = loadMarkdownDir('./content/posts', { schema: postSchema })
 * // { 'hello-world': { id, title, date, tags, published, body } }
 * ```
 *
 * The file name (sans `.md`) is the document id. `body` holds the markdown
 * below the frontmatter. When a zod `schema` is given, each document is
 * validated and invalid files throw with the file name attached.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  createMarkdownStorage,
  markdownStorage,
  parseFrontmatter,
  parseMarkdownFile,
} from '@tanstack/cms-core/storage'
import type {
  MarkdownDoc,
  MarkdownStorageOptions,
} from '@tanstack/cms-core/storage'
import type { z } from 'zod'

export {
  createMarkdownStorage,
  markdownStorage,
  parseFrontmatter,
  parseMarkdownFile,
}
export type { MarkdownDoc, MarkdownStorageOptions }

export interface LoadMarkdownOptions {
  /** Validate each document (frontmatter + body) against this schema. */
  schema?: z.ZodType<Record<string, unknown>>
  /** Recurse into subdirectories (ids become `sub/dir`). Default false. */
  recursive?: boolean
}

/** Load every `.md` file in a directory into an id-keyed document map. */
export function loadMarkdownDir(
  dir: string,
  opts: LoadMarkdownOptions = {},
): Record<string, MarkdownDoc> {
  const docs: Record<string, MarkdownDoc> = {}
  if (!existsSync(dir)) return docs
  const walk = (current: string, prefix: string) => {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry)
      if (statSync(full).isDirectory()) {
        if (opts.recursive) walk(full, `${prefix}${entry}/`)
        continue
      }
      if (!entry.endsWith('.md')) continue
      const id = `${prefix}${entry.slice(0, -3)}`
      const text = readFileSync(full, 'utf8')
      let doc = parseMarkdownFile(id, text)
      if (opts.schema) {
        const parsed = opts.schema.safeParse(doc)
        if (!parsed.success) {
          throw new Error(
            `Invalid frontmatter in ${full}: ${parsed.error.message}`,
          )
        }
        doc = { id: doc.id, body: doc.body, ...parsed.data }
      }
      docs[id] = doc
    }
  }
  walk(dir, '')
  return docs
}
