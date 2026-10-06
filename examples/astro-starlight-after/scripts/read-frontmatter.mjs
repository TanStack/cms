/**
 * Zero-dependency frontmatter reader for Markdown/MDX files.
 *
 * Starlight frontmatter is small and regular (title, description, draft, and a
 * one-level-nested `sidebar:` with order/label/badge), so a full YAML parser
 * isn't needed. `parseDoc(raw)` splits the leading `---` fenced block from the
 * body and returns `{ data, body }`, where `data` is a plain object with
 * scalars coerced (numbers, booleans, quote-stripped strings) and `sidebar`
 * kept as a nested object.
 *
 * Exported so both the migrator and a self-test can use it. Run this file
 * directly for the self-test: `node scripts/read-frontmatter.mjs`.
 */

const coerce = (v) => {
  const s = v.trim()
  if (s === '') return ''
  if (s === 'true') return true
  if (s === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s)
  // strip matching surrounding quotes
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
  if (!match) return { data: {}, body: text.trim() }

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
        // start of a nested block (e.g. `sidebar:`)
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

// --- self-test -------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const sample = `---
title: Getting started
description: "Install it."
draft: true
sidebar:
  order: 2
  label: Widgets
---

# Body

Hello.`
  const { data, body } = parseDoc(sample)
  const ok =
    data.title === 'Getting started' &&
    data.description === 'Install it.' &&
    data.draft === true &&
    data.sidebar.order === 2 &&
    data.sidebar.label === 'Widgets' &&
    body.startsWith('# Body')
  console.log(ok ? 'read-frontmatter self-test: PASS' : 'FAIL', { data, body })
  if (!ok) process.exit(1)
}
