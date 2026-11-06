/**
 * Data migration template: Payload → TanStack CMS.
 *
 * Copy this file (and lexical-to-markdown.mjs) into the target app's scripts/,
 * then edit the CONFIG block to match the source Payload collections. Run it
 * with the Payload app serving its REST API:
 *
 *   node scripts/migrate-data.mjs            # defaults to http://localhost:3010
 *   node scripts/migrate-data.mjs http://localhost:3010
 *   node scripts/migrate-data.mjs http://localhost:3010 --export cms-export.json
 *
 * It fetches each source collection, maps fields (converting Lexical rich text
 * to markdown and upload relations to media URLs), and writes the TanStack CMS
 * core store shape to OUT as a committed seed (src/seed-data.ts). With
 * `--export <file>` it also writes a CMS export (`tanstack-cms-export` v1) to
 * load with `tanstack-cms import <file>`.
 *
 * This is the data half. The schema half is the hand-written src/cms.definition.ts
 * (see SKILL.md's field/block mapping tables).
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { lexicalToMarkdown } from './lexical-to-markdown.mjs'

const args = process.argv.slice(2)
const exportFlag = args.indexOf('--export')
const EXPORT_FILE = exportFlag === -1 ? null : args[exportFlag + 1]
const positional =
  exportFlag === -1
    ? args
    : args.filter((_, i) => i !== exportFlag && i !== exportFlag + 1)
const SRC = positional[0] || 'http://localhost:3010'
const here = dirname(fileURLToPath(import.meta.url))
const OUT = join(here, '..', 'src', 'seed-data.ts')

// ===========================================================================
// CONFIG — EDIT THIS to match the source Payload app.
//
// `kind` tells the mapper how to convert each field:
//   'scalar'   copy as-is (text, textarea, number, checkbox, select, date,
//              email, json, point…; `select` with hasMany stays an array)
//   'image'    upload relation → media URL string ('' if unresolved)
//   'markdown' Lexical richText → markdown string
//   'blocks'   Payload blocks array → core blocks (uses `blocks` below)
//   'relation' relationship/upload-to-a-collection → target id (or array of
//              ids with hasMany). Polymorphic `{ relationTo, value }` → value.
//   'group'    group → nested object (uses `fields` below, same kinds)
//   'array'    array → list of nested objects (uses `fields` below)
//
// For a 'blocks' field, map each Payload blockType to a core block `_type` and
// its fields (same `kind` options; richText block content is usually 'markdown').
// ===========================================================================
const CONFIG = [
  {
    source: 'pages', // Payload collection slug
    target: 'page', // core collection name (must match cms.definition.ts)
    id: (doc) => (doc.slug ?? '').replace(/^\//, '') || 'home',
    fields: [
      { name: 'title', kind: 'scalar' },
      { name: 'slug', kind: 'scalar' },
      { from: 'hero', name: 'hero', kind: 'image' },
      {
        from: 'layout',
        name: 'blocks',
        kind: 'blocks',
        blocks: {
          hero: {
            type: 'hero',
            fields: [
              { name: 'heading', kind: 'scalar' },
              { name: 'subheading', kind: 'scalar' },
              { name: 'image', kind: 'image' },
            ],
          },
          richText: {
            type: 'richText',
            fields: [{ from: 'content', name: 'markdown', kind: 'markdown' }],
          },
          image: {
            type: 'image',
            fields: [
              { name: 'image', kind: 'image' },
              { name: 'caption', kind: 'scalar' },
            ],
          },
          cta: {
            type: 'cta',
            fields: [
              { name: 'heading', kind: 'scalar' },
              { name: 'label', kind: 'scalar' },
              { name: 'href', kind: 'scalar' },
            ],
          },
        },
      },
      { name: 'published', kind: 'scalar' },
    ],
  },
  {
    source: 'posts',
    target: 'post',
    id: (doc) => slugify(doc.title),
    fields: [
      { name: 'title', kind: 'scalar' },
      { name: 'author', kind: 'scalar' },
      { name: 'excerpt', kind: 'scalar' },
      { name: 'body', kind: 'markdown' },
      { name: 'published', kind: 'scalar' },
    ],
  },
]
// ===========================================================================

const slugify = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')

const mediaUrl = (v) => (v && typeof v === 'object' ? (v.url ?? '') : '')

function convertField(doc, field) {
  const raw = doc[field.from ?? field.name]
  switch (field.kind) {
    case 'image':
      return mediaUrl(raw)
    case 'markdown':
      return lexicalToMarkdown(raw)
    case 'relation': {
      const idOf = (v) =>
        v && typeof v === 'object'
          ? String(v.value?.id ?? v.value ?? v.id ?? '')
          : v == null
            ? ''
            : String(v)
      return Array.isArray(raw) ? raw.map(idOf).filter(Boolean) : idOf(raw)
    }
    case 'group': {
      const out = {}
      for (const f of field.fields) out[f.name] = convertField(raw ?? {}, f)
      return out
    }
    case 'array':
      return (raw ?? []).map((item) => {
        const out = {}
        for (const f of field.fields) out[f.name] = convertField(item, f)
        return out
      })
    case 'blocks':
      return (raw ?? [])
        .map((b) => {
          const spec = field.blocks[b.blockType]
          if (!spec) return null // unmapped block → gap report
          const out = { _type: spec.type }
          for (const f of spec.fields) out[f.name] = convertField(b, f)
          return out
        })
        .filter(Boolean)
    case 'scalar':
    default:
      return raw ?? defaultFor(raw)
  }
}

function defaultFor(raw) {
  if (typeof raw === 'boolean') return false
  if (typeof raw === 'number') return 0
  return ''
}

async function fetchAll(collection) {
  const res = await fetch(`${SRC}/api/${collection}?depth=1&limit=1000`)
  if (!res.ok) throw new Error(`GET /api/${collection} → ${res.status}`)
  return (await res.json()).docs ?? []
}

/** The documents as a CMS export (`tanstack-cms import` input). */
function toCmsExport(documents) {
  return {
    format: 'tanstack-cms-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    documents: Object.entries(documents).flatMap(([collection, docs]) =>
      Object.entries(docs).map(([id, doc]) => ({ collection, id, doc })),
    ),
  }
}

async function main() {
  const documents = {}
  for (const spec of CONFIG) {
    documents[spec.target] = {}
    const docs = await fetchAll(spec.source)
    for (const doc of docs) {
      const row = {}
      for (const field of spec.fields)
        row[field.name] = convertField(doc, field)
      // Payload drafts (versions.drafts) carry `_status`
      if (doc._status && !('published' in row))
        row.published = doc._status === 'published'
      documents[spec.target][spec.id(doc)] = row
    }
    console.log(
      `  ${spec.source} → ${spec.target}: ${Object.keys(documents[spec.target]).length} docs`,
    )
  }

  const banner =
    '// GENERATED by scripts/migrate-data.mjs (payload-to-tanstack-cms skill).\n' +
    '// Edit the source Payload app and re-run, or treat this as the source of truth.\n'
  const body =
    `import type { SeedStore } from '@tanstack/cms-core'\n\n` +
    `export const seedDocuments: SeedStore['documents'] =\n` +
    `${JSON.stringify(documents, null, 2)}\n`
  writeFileSync(OUT, banner + '\n' + body)
  console.log(`Wrote ${OUT}`)

  if (EXPORT_FILE) {
    const file = resolve(EXPORT_FILE)
    writeFileSync(file, JSON.stringify(toCmsExport(documents), null, 2) + '\n')
    console.log(
      `Wrote ${file} (load it with: tanstack-cms import ${EXPORT_FILE})`,
    )
  }
}

main().catch((e) => {
  console.error('Migration failed:', e)
  process.exit(1)
})
