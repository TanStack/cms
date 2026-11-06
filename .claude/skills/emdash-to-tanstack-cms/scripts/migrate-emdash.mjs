/**
 * Data migration: EmDash → TanStack CMS.
 *
 * Copy this file (with portable-text-to-markdown.mjs) into the target app's
 * scripts/, then run it against the EmDash source's seed file. EmDash's content
 * REST API requires auth, but its `seed/seed.json` is the canonical, auth-free,
 * reproducible export of the whole site (collections, fields, and content), so
 * the migration reads that file directly — no running EmDash server needed:
 *
 *   node scripts/migrate-emdash.mjs ../emdash-before/seed/seed.json
 *   node scripts/migrate-emdash.mjs ../emdash-before/seed/seed.json --export cms-export.json
 *
 * It converts each entry's fields (Portable Text → Markdown, media refs → URLs,
 * taxonomy terms → multiselect values, bylines → `author` relations) and writes
 * the TanStack CMS core store shape to OUT (src/seed-data.ts) as a committed
 * seed. With `--export <file>` it also writes a CMS export
 * (`tanstack-cms-export` v1) to load with `tanstack-cms import <file>`.
 *
 * This is the data half. The schema half is the hand-written src/cms.definition.ts
 * (see SKILL.md's field/collection mapping tables).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import {
  portableTextToMarkdown,
  KNOWN_BLOCK_TYPES,
} from './portable-text-to-markdown.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const exportFlag = args.indexOf('--export')
const EXPORT_FILE = exportFlag === -1 ? null : args[exportFlag + 1]
const positional =
  exportFlag === -1
    ? args
    : args.filter((_, i) => i !== exportFlag && i !== exportFlag + 1)
const SRC =
  positional[0] || join(here, '..', '..', 'emdash-before', 'seed', 'seed.json')
const OUT = join(here, '..', 'src', 'seed-data.ts')

// ===========================================================================
// CONFIG — EDIT THIS to match the source EmDash collections.
//
// `kind` tells the mapper how to convert each field:
//   'scalar'    copy as-is (string, text, number, boolean, datetime, slug, url)
//   'image'     media ref ($media.url / asset.url) → URL string
//   'markdown'  Portable Text → markdown string (flat field)
//   'blocks'    Portable Text → core blocks: one richText block (markdown)
//   'status'    entry status → boolean `published` (status === 'published')
//   'taxonomy'  entry.taxonomies[taxonomy] term slugs → multiselect values
//   'bylines'   entry.bylines → `author` document ids (relation, many: true)
//   'byline-names' entry.bylines → display names, joined (plain text credit)
//
// EmDash entries are `{ id, slug, status, data: { ...fields }, taxonomies,
// bylines }`. `from` reads data[from]; `name` is the target core field name.
// The core `page` collection must own a `blocks` field (and be named `page`)
// for the public renderer /p/:id + on-page agent to work.
// ===========================================================================
const CONFIG = [
  {
    source: 'pages',
    target: 'page',
    fields: [
      { name: 'title', kind: 'scalar' },
      { from: '__slug', name: 'slug', kind: 'scalar' },
      { from: 'content', name: 'blocks', kind: 'blocks' },
      { from: '__status', name: 'published', kind: 'status' },
    ],
  },
  {
    source: 'posts',
    target: 'post',
    fields: [
      { name: 'title', kind: 'scalar' },
      { from: '__slug', name: 'slug', kind: 'scalar' },
      { from: 'featured_image', name: 'hero', kind: 'image' }, // → shows in list view
      { name: 'excerpt', kind: 'scalar' },
      { from: 'content', name: 'body', kind: 'markdown' },
      { name: 'author', kind: 'byline-names' },
      { name: 'authors', kind: 'bylines' },
      { name: 'categories', kind: 'taxonomy', taxonomy: 'category' },
      { name: 'tags', kind: 'taxonomy', taxonomy: 'tag' },
      { from: '__status', name: 'published', kind: 'status' },
    ],
  },
]
// EmDash `bylines` (site-level credit records) → this core collection, keyed
// by byline slug. Set to null to skip.
const BYLINE_TARGET = 'author'
// ===========================================================================

const imageUrl = (v) =>
  v && typeof v === 'object'
    ? (v.$media?.url ?? v.asset?.url ?? v.url ?? '')
    : ''

function convertField(entry, field, bylines) {
  // synthetic fields pull from the entry envelope, not entry.data
  if (field.from === '__slug') return entry.slug ?? entry.id ?? ''
  if (field.kind === 'status') return entry.status === 'published'
  if (field.kind === 'taxonomy') {
    return [...(entry.taxonomies?.[field.taxonomy] ?? [])]
  }
  if (field.kind === 'bylines') {
    return (entry.bylines ?? [])
      .map((b) => bylines.get(b.byline)?.slug)
      .filter(Boolean)
  }
  if (field.kind === 'byline-names') {
    return (entry.bylines ?? [])
      .map((b) => bylines.get(b.byline)?.displayName)
      .filter(Boolean)
      .join(', ')
  }

  const raw = entry.data?.[field.from ?? field.name]
  switch (field.kind) {
    case 'image':
      return imageUrl(raw)
    case 'markdown':
      return portableTextToMarkdown(raw)
    case 'blocks':
      return [{ _type: 'richText', markdown: portableTextToMarkdown(raw) }]
    case 'scalar':
    default:
      return raw ?? ''
  }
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

function main() {
  const seed = JSON.parse(readFileSync(SRC, 'utf8'))
  const documents = {}
  const unknownBlockTypes = new Set()
  const bylines = new Map((seed.bylines ?? []).map((b) => [b.id, b]))

  if (BYLINE_TARGET) {
    documents[BYLINE_TARGET] = {}
    for (const b of bylines.values()) {
      documents[BYLINE_TARGET][b.slug] = {
        name: b.displayName ?? b.slug,
        slug: b.slug,
        guest: b.isGuest === true,
      }
    }
    console.log(
      `  bylines → ${BYLINE_TARGET}: ${Object.keys(documents[BYLINE_TARGET]).length} docs`,
    )
  }

  for (const spec of CONFIG) {
    documents[spec.target] = {}
    const entries = seed.content?.[spec.source] ?? []
    for (const entry of entries) {
      // record any Portable Text block types the converter doesn't handle
      for (const f of spec.fields) {
        if (f.kind === 'markdown' || f.kind === 'blocks') {
          for (const b of entry.data?.[f.from ?? f.name] ?? []) {
            if (!KNOWN_BLOCK_TYPES.includes(b?._type))
              unknownBlockTypes.add(b?._type)
          }
        }
      }
      const id = entry.slug ?? entry.id
      const row = {}
      for (const f of spec.fields) row[f.name] = convertField(entry, f, bylines)
      documents[spec.target][id] = row
    }
    console.log(
      `  ${spec.source} → ${spec.target}: ${Object.keys(documents[spec.target]).length} docs`,
    )
  }

  // multiselect options for cms.definition.ts: every taxonomy's terms
  for (const tax of seed.taxonomies ?? []) {
    const terms = (tax.terms ?? []).map((t) => `${t.slug} (${t.label})`)
    console.log(`  taxonomy ${tax.name} options: ${terms.join(', ')}`)
  }
  if (unknownBlockTypes.size) {
    console.log(
      `  unhandled Portable Text block types (gap report): ${[...unknownBlockTypes].join(', ')}`,
    )
  }

  const banner =
    '// GENERATED by scripts/migrate-emdash.mjs (emdash-to-tanstack-cms skill).\n' +
    '// Re-run against the EmDash seed.json, or treat this as the source of truth.\n'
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

main()
