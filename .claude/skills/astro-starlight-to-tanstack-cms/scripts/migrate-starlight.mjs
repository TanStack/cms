/**
 * Data migration: Astro Starlight → TanStack CMS.
 *
 * Copy this file (with read-frontmatter.mjs and mdx-to-markdown.mjs) into the
 * target app's scripts/, then run it against the Starlight source **directory**
 * (no server needed — Starlight content is files on disk):
 *
 *   node scripts/migrate-starlight.mjs ../astro-starlight-before
 *   node scripts/migrate-starlight.mjs ../astro-starlight-before --export cms-export.json
 *
 * It walks `<src>/src/content/docs`, parses each Markdown/MDX file's
 * frontmatter + body, flattens MDX to Markdown, records each page's Starlight
 * URL as a `redirect` document (so old links and bookmarks keep working), and
 * writes the TanStack CMS core store shape to OUT (src/seed-data.ts) as a
 * committed seed. Each doc's body carries over 1:1 into a single `richText`
 * block — there is no Lexical step. With `--export <file>` it also writes a
 * CMS export (`tanstack-cms-export` v1) to load with `tanstack-cms import`.
 *
 * This is the data half. The schema half is the hand-written src/cms.definition.ts
 * (see SKILL.md's frontmatter → field mapping table).
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, extname, resolve } from 'node:path'
import { parseDoc } from './read-frontmatter.mjs'
import { mdxToMarkdown } from './mdx-to-markdown.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const exportFlag = args.indexOf('--export')
const EXPORT_FILE = exportFlag === -1 ? null : args[exportFlag + 1]
const positional =
  exportFlag === -1
    ? args
    : args.filter((_, i) => i !== exportFlag && i !== exportFlag + 1)
const SRC = positional[0] || join(here, '..', '..', 'astro-starlight-before')
const DOCS_DIR = join(SRC, 'src', 'content', 'docs')
const OUT = join(here, '..', 'src', 'seed-data.ts')

// ===========================================================================
// CONFIG — the target core collection and how Starlight frontmatter maps onto
// its fields. The body is always one `richText` block (markdown). Named `page`
// so the docs layout and on-page agent — both wired to the `page` convention —
// work unchanged. The slug is a nested `slug` field, so `createRoutes` serves
// each page at its locator under the collection's publicPrefix.
// ===========================================================================
const TARGET = 'page'

// slug: docs path relative to content/docs, without extension.
//   index            → "/"          (root)
//   start/index      → "/start"
//   start/getting-started → "/start/getting-started"
const toSlug = (relPath) => {
  const noExt = relPath.slice(0, relPath.length - extname(relPath).length)
  const parts = noExt.split('/').filter((p) => p !== 'index')
  return '/' + parts.join('/')
}
// id: stable key for the core store. root → "home"; else slug minus leading "/"
// with "/" → "-".
const toId = (slug) =>
  slug === '/' ? 'home' : slug.replace(/^\//, '').replace(/\//g, '-')
// The page's URL in the new app — its slug under the collection's
// publicPrefix — where the old Starlight URL (= its slug) redirects.
// REDIRECTS is the redirectsCollection() name (null to skip).
const PUBLIC_PREFIX = '/docs'
const toUrl = (slug) => (slug === '/' ? PUBLIC_PREFIX : PUBLIC_PREFIX + slug)
const REDIRECTS = 'redirect'
// ===========================================================================

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.mdx?$/.test(name)) out.push(full)
  }
  return out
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
  const files = walk(DOCS_DIR).sort()
  const documents = { [TARGET]: {} }
  if (REDIRECTS) documents[REDIRECTS] = {}
  const flattened = new Set() // component names → gap report

  for (const file of files) {
    const relPath = relative(DOCS_DIR, file).split('\\').join('/')
    const { data, body } = parseDoc(readFileSync(file, 'utf8'))
    const { markdown, components } = mdxToMarkdown(body)
    components.forEach((c) => flattened.add(c))

    const slug = toSlug(relPath)
    documents[TARGET][toId(slug)] = {
      title: data.title ?? '',
      description: data.description ?? '',
      slug,
      sidebarLabel: data.sidebar?.label ?? '',
      sidebarOrder: data.sidebar?.order ?? 0,
      blocks: [{ _type: 'richText', markdown }],
      published: data.draft !== true,
    }
    // drafts were never served by Starlight, so they have no old URL
    if (REDIRECTS && slug !== '/' && data.draft !== true) {
      documents[REDIRECTS][toId(slug)] = {
        from: slug,
        to: toUrl(slug),
        permanent: true,
      }
    }
  }

  const count = Object.keys(documents[TARGET]).length
  console.log(`  content/docs → ${TARGET}: ${count} docs`)
  if (REDIRECTS) {
    const n = Object.keys(documents[REDIRECTS]).length
    console.log(`  Starlight URLs → ${REDIRECTS}: ${n} docs`)
  }
  if (flattened.size) {
    console.log(
      `  flattened MDX components (gap report): ${[...flattened].sort().join(', ')}`,
    )
  }

  const banner =
    '// GENERATED by scripts/migrate-starlight.mjs (astro-starlight-to-tanstack-cms skill).\n' +
    '// Re-run against the Starlight source, or treat this as the source of truth.\n'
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
