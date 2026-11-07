/**
 * YAML frontmatter parsing for `.md` content files — used by
 * `@tanstack/cms-api/markdown`'s `loadMarkdownDir()`. Pure (no `node:fs`): the
 * caller reads files; this parses their text.
 */
import type { Doc } from '../schema'

export interface MarkdownDoc {
  id: string
  body: string
  [key: string]: unknown
}

function parseScalar(raw: string): unknown {
  if (raw === '' || raw === '~' || raw === 'null') return null
  if (raw === 'true') return true
  if (raw === 'false') return false
  const quoted = /^(['"])([\s\S]*)\1$/.exec(raw)
  if (quoted) return quoted[2]
  if (/^\[.*\]$/.test(raw)) {
    const inner = raw.slice(1, -1).trim()
    if (!inner) return []
    return inner.split(',').map((s) => parseScalar(s.trim()))
  }
  const num = Number(raw)
  if (raw !== '' && !Number.isNaN(num)) return num
  return raw
}

/**
 * YAML frontmatter parser supporting scalars, quoted strings, inline arrays,
 * block arrays (`- item`), multiline strings (`|` / `>`), and nested objects.
 */
export function parseFrontmatter(text: string): {
  data: Record<string, unknown>
  body: string
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!match) return { data: {}, body: text }
  const data: Record<string, unknown> = {}
  const lines = (match[1] ?? '').split(/\r?\n/)

  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      i++
      continue
    }
    const colon = line.indexOf(':')
    if (colon < 0) {
      i++
      continue
    }
    const key = line.slice(0, colon).trim()
    const raw = line.slice(colon + 1).trim()
    i++

    // Multiline block scalar (`|` or `>`)
    if (raw === '|' || raw === '>') {
      const blockLines: Array<string> = []
      let baseIndent = -1
      while (i < lines.length) {
        const nextLine = lines[i] ?? ''
        const nextTrim = nextLine.trim()
        if (!nextTrim) {
          blockLines.push('')
          i++
          continue
        }
        const indent = nextLine.search(/\S/)
        if (baseIndent < 0) baseIndent = indent
        if (indent === 0) break
        blockLines.push(nextLine.slice(Math.min(indent, baseIndent)))
        i++
      }
      data[key] =
        raw === '>'
          ? blockLines.join(' ').replace(/\s+/g, ' ').trim()
          : blockLines.join('\n').replace(/\n+$/, '')
      continue
    }

    // Empty value after colon: check for indented block list or nested object
    if (raw === '') {
      const items: Array<unknown> = []
      const nested: Record<string, unknown> = {}
      let mode: 'list' | 'object' | null = null
      while (i < lines.length) {
        const nextLine = lines[i] ?? ''
        const nextTrim = nextLine.trim()
        if (!nextTrim || nextTrim.startsWith('#')) {
          i++
          continue
        }
        const indent = nextLine.search(/\S/)
        if (indent <= 0 && !nextTrim.startsWith('- ')) break
        if (nextTrim.startsWith('- ')) {
          if (mode === 'object') break
          mode = 'list'
          items.push(parseScalar(nextTrim.slice(2).trim()))
          i++
        } else if (indent > 0 && nextTrim.includes(':')) {
          if (mode === 'list') break
          mode = 'object'
          const subColon = nextTrim.indexOf(':')
          const subKey = nextTrim.slice(0, subColon).trim()
          const subRaw = nextTrim.slice(subColon + 1).trim()
          nested[subKey] = parseScalar(subRaw)
          i++
        } else {
          break
        }
      }
      if (mode === 'list') data[key] = items
      else if (mode === 'object') data[key] = nested
      else data[key] = null
      continue
    }

    data[key] = parseScalar(raw)
  }

  return { data, body: match[2] ?? '' }
}

function parseMarkdownDoc(text: string, bodyField = 'body'): Doc {
  const { data, body } = parseFrontmatter(text)
  return {
    [bodyField]: body.trim(),
    ...(data as Doc),
  }
}

/** Parse one markdown file into a document. */
export function parseMarkdownFile(
  id: string,
  text: string,
  bodyField = 'body',
): MarkdownDoc {
  const doc = parseMarkdownDoc(text, bodyField)
  return { id, body: String(doc[bodyField] ?? ''), ...doc }
}
