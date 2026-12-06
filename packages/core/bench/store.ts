/**
 * Store benchmarks against the default node:sqlite adapter.
 *
 *   pnpm --filter @tanstack/cms-core bench            # 10k and 100k documents
 *   pnpm --filter @tanstack/cms-core bench --docs 50000 --check
 *
 * `--check` exits non-zero when a p95 exceeds its budget (see BUDGETS_MS).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { defineCms } from '../src/index'
import {
  CMS_EXPORT_FORMAT,
  CMS_EXPORT_VERSION,
  buildSitemap,
  closeStore,
  commitDocument,
  exportContent,
  importContent,
  publicContext,
  systemContext,
  queryDocumentSummariesAs,
  getAs,
  listAs,
} from '../src/server'
import type { CmsExportDocument } from '../src/server'

/** p95 budgets per operation, in milliseconds, at the largest size measured. */
const BUDGETS_MS: Record<string, number> = {
  'commit (update)': 25,
  'read by id': 5,
  'list page 1 (updatedAt desc)': 150,
  'list page 1 (title asc)': 150,
  'list search': 400,
  'list published filter': 150,
  'list deep page': 200,
  'public query (published)': 150,
  'find by slug': 10,
}

const { values } = parseArgs({
  options: {
    docs: { type: 'string', multiple: true },
    check: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
  },
})

const sizes = (values.docs ?? ['10000', '100000']).map(Number)

const CATEGORIES = ['announcement', 'tutorial', 'architecture', 'release']
const WORDS =
  'cms content router query table form store start virtual ranger pacer db'.split(
    ' ',
  )

function words(i: number, n: number): string {
  let out = ''
  for (let k = 0; k < n; k++)
    out += `${WORDS[(i * 7 + k * 13) % WORDS.length]} `
  return out.trim()
}

function makeDoc(i: number) {
  return {
    title: `Post ${i} about ${words(i, 3)}`,
    slug: `post-${i}`,
    category: CATEGORIES[i % CATEGORIES.length],
    tags: [WORDS[i % WORDS.length], WORDS[(i + 3) % WORDS.length]],
    body: `# Post ${i}\n\n${words(i, 120)}`,
    published: i % 3 !== 0,
  }
}

async function time(n: number, fn: (i: number) => Promise<unknown>) {
  const samples: Array<number> = []
  for (let i = 0; i < n; i++) {
    const start = performance.now()
    await fn(i)
    samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  const pct = (p: number) =>
    samples[Math.min(samples.length - 1, Math.floor(samples.length * p))]!
  return { n, p50: pct(0.5), p95: pct(0.95), max: samples.at(-1)! }
}

interface Row {
  docs: number
  op: string
  n: number
  p50: number
  p95: number
  max: number
}

async function run(size: number): Promise<Array<Row>> {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-bench-'))
  defineCms({
    dataDir,
    // Core ships no storage default (capability seams); the benchmark measures
    // the real embedded Postgres engine, so inject it explicitly.
    storage: createPgliteStorage({ dataDir: join(dataDir, 'pglite') }),
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        path: (_doc, id) => `/post/${id}`,
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
          {
            name: 'category',
            label: 'Category',
            type: 'select',
            options: CATEGORIES,
          },
          { name: 'tags', label: 'Tags', type: 'multiselect' },
          { name: 'body', label: 'Body', type: 'markdown' },
          { name: 'published', label: 'Published', type: 'boolean' },
        ],
      },
    ],
    blockTypes: [],
  })

  const rows: Array<Row> = []
  const record = (op: string, r: Awaited<ReturnType<typeof time>>) =>
    rows.push({ docs: size, op, ...r })

  try {
    const documents: Array<CmsExportDocument> = Array.from(
      { length: size },
      (_, i) => ({ collection: 'post', id: `post-${i}`, doc: makeDoc(i) }),
    )
    record(
      'seed (import, total)',
      await time(1, () =>
        importContent({
          format: CMS_EXPORT_FORMAT,
          version: CMS_EXPORT_VERSION,
          exportedAt: new Date().toISOString(),
          documents,
        }),
      ),
    )

    const pick = (i: number) => (i * 7919) % size
    record(
      'commit (update)',
      await time(200, (i) =>
        commitDocument('post', `post-${pick(i)}`, {
          ...makeDoc(pick(i)),
          title: `Edited ${i}`,
        }),
      ),
    )
    record(
      'read by id',
      await time(1000, (i) =>
        getAs(systemContext('test'), {
          collection: 'post',
          id: `post-${pick(i)}`,
          staged: false,
          populate: false,
        }),
      ),
    )
    record(
      'list page 1 (updatedAt desc)',
      await time(50, () =>
        queryDocumentSummariesAs(systemContext('test'), {
          collection: 'post',
          sort: { field: 'updatedAt', dir: 'desc' },
          limit: 25,
          offset: 0,
        }),
      ),
    )
    record(
      'list page 1 (title asc)',
      await time(50, () =>
        queryDocumentSummariesAs(systemContext('test'), {
          collection: 'post',
          sort: { field: 'title', dir: 'asc' },
          limit: 25,
          offset: 0,
        }),
      ),
    )
    record(
      'list search',
      await time(20, (i) =>
        queryDocumentSummariesAs(systemContext('test'), {
          collection: 'post',
          search: WORDS[i % WORDS.length],
          limit: 25,
          offset: 0,
        }),
      ),
    )
    record(
      'list published filter',
      await time(50, () =>
        queryDocumentSummariesAs(systemContext('test'), {
          collection: 'post',
          status: 'published',
          limit: 25,
          offset: 0,
        }),
      ),
    )
    record(
      'list deep page',
      await time(20, () =>
        queryDocumentSummariesAs(systemContext('test'), {
          collection: 'post',
          limit: 25,
          offset: Math.max(0, size - 50),
        }),
      ),
    )
    record(
      'public query (published)',
      await time(50, () =>
        listAs(publicContext(), {
          collection: 'post',
          limit: 20,
          offset: 0,
          populate: false,
        }),
      ),
    )
    record(
      'find by slug',
      await time(500, (i) =>
        getAs(systemContext('test'), {
          collection: 'post',
          locator: `post-${pick(i)}`,
          populate: false,
        }),
      ),
    )
    record(
      'sitemap (total)',
      await time(1, () => buildSitemap('https://example.com')),
    )
    record('export (total)', await time(1, () => exportContent()))
  } finally {
    await closeStore()
    rmSync(dataDir, { recursive: true, force: true })
  }
  return rows
}

const all: Array<Row> = []
for (const size of sizes) all.push(...(await run(size)))

if (values.json) {
  console.log(JSON.stringify(all, null, 2))
} else {
  const fmt = (ms: number) => ms.toFixed(ms < 10 ? 2 : 0).padStart(9)
  console.log(
    `${'docs'.padStart(7)}  ${'operation'.padEnd(30)} ${'n'.padStart(5)} ${'p50 ms'.padStart(9)} ${'p95 ms'.padStart(9)} ${'max ms'.padStart(9)}`,
  )
  for (const r of all) {
    console.log(
      `${String(r.docs).padStart(7)}  ${r.op.padEnd(30)} ${String(r.n).padStart(5)} ${fmt(r.p50)} ${fmt(r.p95)} ${fmt(r.max)}`,
    )
  }
}

if (values.check) {
  const largest = Math.max(...sizes)
  const over = all.filter(
    (r) =>
      r.docs === largest && r.op in BUDGETS_MS && r.p95 > BUDGETS_MS[r.op]!,
  )
  for (const r of over) {
    console.error(
      `over budget: ${r.op} p95 ${r.p95.toFixed(1)}ms > ${BUDGETS_MS[r.op]}ms at ${r.docs} docs`,
    )
  }
  if (over.length) process.exitCode = 1
}
