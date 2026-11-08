/**
 * Zero-dependency frontmatter reader for Markdown/MDX files.
 *
 * TanStack docs frontmatter is small and regular (mostly `title`, sometimes
 * `id`/`description`/`sidebar`), so a full YAML parser isn't needed.
 * `parseDoc(raw)` splits the leading `---` fenced block from the body and
 * returns `{ data, body, frontmatterError }`, where `data` is a plain object
 * with scalars coerced and one level of nesting kept (e.g. `sidebar:`).
 *
 * `frontmatterError` is a string when a `---` fence was opened but never
 * closed — the one malformed-frontmatter case worth surfacing in the report.
 *
 * Adapted from examples/astro-starlight-after/scripts/read-frontmatter.mjs.
 */

const coerce = (v) => {
  const s = v.trim()
  if (s === '') return ''
  if (s === 'true') return true
  if (s === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s)
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    return s.slice(1, -1)
  }
  return s
}

/** Parse a `---` fenced frontmatter block (one level of nesting) + the body. */
export function parseDoc(raw) {
  const text = raw.replace(/^﻿/, '') // strip BOM
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!match) {
    // An opening fence with no closing fence is malformed; a file with no
    // frontmatter at all is fine (body only).
    if (/^---\r?\n/.test(text)) {
      return {
        data: {},
        body: text.trim(),
        frontmatterError: 'opening --- fence has no closing --- fence',
      }
    }
    return { data: {}, body: text.trim() }
  }

  const [, fm, body] = match
  const data = {}
  let parentKey = null

  for (const line of fm.split(/\r?\n/)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    const content = line.trim()
    const colon = content.indexOf(':')
    if (colon === -1) continue
    const key = content.slice(0, colon).trim()
    const value = content.slice(colon + 1).trim()

    if (indent === 0) {
      if (value === '') {
        parentKey = key
        data[key] = {}
      } else {
        parentKey = null
        data[key] = coerce(value)
      }
    } else if (parentKey) {
      data[parentKey][key] = coerce(value)
    }
  }

  return { data, body: body.trim() }
}

export default parseDoc
