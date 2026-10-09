/**
 * `@tanstack/cms-api` markdown source — static markdown files marshalled
 * into typed documents.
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
 * import { loadMarkdownDir } from '@tanstack/cms-api/markdown'
 *
 * const docs = loadMarkdownDir('./content/posts', { schema: postSchema })
 * // { 'hello-world': { id, title, date, tags, published, body } }
 * ```
 *
 * The file name (sans `.md`) is the document id. `body` holds the markdown
 * below the frontmatter. When a zod `schema` is given, each document is
 * validated and invalid files throw with the file name attached.
 *
 * This is the "static" rung of the data-layer ladder: files in, typed
 * collections out — no database, no server state.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { z } from 'zod'

export interface MarkdownDoc {
  id: string
  body: string
  [key: string]: unknown
}

export interface LoadMarkdownOptions {
  /** Validate each document (frontmatter + body) against this schema. */
  schema?: z.ZodType<Record<string, unknown>>
  /** Recurse into subdirectories (ids become `sub/dir`). Default false. */
  recursive?: boolean
}

/** Minimal YAML-subset frontmatter parser: strings, numbers, booleans, dates, inline arrays. */
export function parseFrontmatter(text: string): {
  data: Record<string, unknown>
  body: string
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!match) return { data: {}, body: text }
  const data: Record<string, unknown> = {}
  const frontmatter = match[1] ?? ''
  for (const line of frontmatter.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim()
    const raw = line.slice(colon + 1).trim()
    data[key] = parseScalar(raw)
  }
  return { data, body: match[2] ?? '' }
}

function parseScalar(raw: string): unknown {
  if (raw === '' || raw === '~' || raw === 'null') return null
  if (raw === 'true') return true
  if (raw === 'false') return false
  const quoted = /^(['"])([\s\S]*)\1$/.exec(raw)
  if (quoted) return quoted[2]
  if (/^\[.*\]$/.test(raw)) {
    return raw
      .slice(1, -1)
      .split(',')
      .map((s) => parseScalar(s.trim()))
      .filter((v) => v !== null || true)
  }
  const num = Number(raw)
  if (raw !== '' && !Number.isNaN(num)) return num
  return raw
}

/** Parse one markdown file into a document. */
export function parseMarkdownFile(id: string, text: string): MarkdownDoc {
  const { data, body } = parseFrontmatter(text)
  return { id, body: body.trim(), ...data }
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
