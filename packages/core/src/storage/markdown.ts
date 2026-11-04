/**
 * `createMarkdownStorage()` — a read-only `StorageAdapter` backed by `.md` files
 * with YAML frontmatter on disk.
 *
 * Can be attached to a single collection (`defineCollection({ storage: createMarkdownStorage(...) })`)
 * or to the whole CMS (`defineCms({ storage: createMarkdownStorage(...) })`).
 *
 * Isomorphic-safe: `node:fs` and `node:path` are loaded lazily on the server
 * via `nodeImport`, so `createMarkdownStorage()` can be constructed in `cms.config.ts`.
 */
import { getCmsConfig } from '../config'
import { CmsError } from '../errors'
import { getSlugField } from '../schema'
import { groupRecords } from './aggregations'
import { nodeImport } from './node-import'
import { assertWhereClause, matchesWhere, recordValue } from './where'
import type * as NodeFs from 'node:fs'
import type * as NodePath from 'node:path'
import type { Doc } from '../schema'
import type {
  DocumentIndex,
  IndexedDocumentRecord,
  StorageAdapter,
  StorageOps,
  StorageQuery,
  StorageQueryResult,
} from './types'

export interface MarkdownDoc {
  id: string
  body: string
  [key: string]: unknown
}

export interface MarkdownStorageOptions {
  /**
   * Directory containing `.md` files (or per-collection subdirectories).
   * Defaults to `<cwd>/content`. May be a function so `process.cwd()` is only
   * evaluated on the server.
   */
  dir?: string | (() => string)
  /**
   * Optional explicit mapping from collection name to directory path.
   */
  collections?: Record<string, string | (() => string)>
  /**
   * Document field that receives the markdown body below the frontmatter.
   * Defaults to `'body'`.
   */
  bodyField?: string
  /**
   * Recurse into subdirectories (document ids become `sub/dir`). Default `false`.
   */
  recursive?: boolean
  /**
   * Value for `published` when frontmatter omits it. Defaults to `true`.
   */
  defaultPublished?: boolean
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

function indexForMarkdownDoc(
  collectionName: string,
  id: string,
  doc: Doc,
): DocumentIndex {
  let titleField = 'title'
  let slugField = 'slug'
  try {
    const col = getCmsConfig().collections[collectionName]
    if (col) {
      titleField = col.titleField
      slugField = getSlugField(col) ?? 'slug'
    }
  } catch {
    // standalone adapter usage without registered CMS config
  }
  const raw = doc as Record<string, unknown>
  const rawSlug = raw[slugField] ?? raw.slug
  const slug = typeof rawSlug === 'string' ? rawSlug.replace(/^\/+/, '') : ''
  const publishAt = raw.publishAt
  const unpublishAt = raw.unpublishAt
  const deletedAt = raw.deletedAt
  return {
    published: Boolean(raw.published),
    locale: typeof doc.locale === 'string' && doc.locale ? doc.locale : 'en',
    slug: slug || null,
    title: String(raw[titleField] ?? id),
    publishAt: typeof publishAt === 'string' && publishAt ? publishAt : null,
    unpublishAt:
      typeof unpublishAt === 'string' && unpublishAt ? unpublishAt : null,
    deletedAt: typeof deletedAt === 'string' && deletedAt ? deletedAt : null,
  }
}

function extractSortValue(
  r: IndexedDocumentRecord,
  field: string,
): string | number | boolean | null | undefined {
  switch (field) {
    case 'id':
      return r.id
    case 'title':
      return r.title
    case 'updatedAt':
    case '_updatedAt':
      return r.updatedAt
    case 'publishAt':
      return r.publishAt
    case 'unpublishAt':
      return r.unpublishAt
    case 'published':
      return r.published ? 1 : 0
    case 'locale':
      return r.locale
    case 'slug':
      return r.slug
    default: {
      const v = recordValue(r, field)
      if (
        typeof v === 'string' ||
        typeof v === 'number' ||
        typeof v === 'boolean'
      ) {
        return v
      }
      return null
    }
  }
}

/**
 * Shared in-memory `StorageQuery` evaluator used by `createMarkdownStorage` and
 * cross-adapter composite queries.
 */
export function evaluateStorageQuery(
  allRecords: ReadonlyArray<IndexedDocumentRecord>,
  query: StorageQuery,
): StorageQueryResult {
  if (query.collections.length === 0) return { items: [], total: 0 }
  for (const clause of query.where ?? []) assertWhereClause(clause)
  const colOrder = new Map(query.collections.map((c, idx) => [c, idx]))
  const needle = query.search?.trim().toLowerCase()

  const filtered = allRecords.filter((r) => {
    if (!colOrder.has(r.collection)) return false
    if (query.trashedOnly) {
      if (!r.deletedAt) return false
    } else if (!query.includeDeleted && r.deletedAt) return false
    if (query.publishedOnly && !r.published) return false
    if (query.locale && r.locale !== query.locale) return false
    if (needle) {
      const hay = `${r.title}\n${r.id}\n${JSON.stringify(r.doc)}`.toLowerCase()
      if (!hay.includes(needle)) return false
    }
    if (
      query.textQuery &&
      !query.textQuery.terms.every((term) =>
        query.textQuery?.fields.some((field) => {
          const value = recordValue(r, field)
          return (
            typeof value === 'string' &&
            value.toLowerCase().includes(term.toLowerCase())
          )
        }),
      )
    )
      return false
    return matchesWhere(r, query.where)
  })

  const relevance = query.relevance
  const score = (record: IndexedDocumentRecord) =>
    relevance?.fields.reduce((sum, field) => {
      const value = recordValue(record, field)
      return (
        sum +
        (typeof value === 'string'
          ? relevance.terms.filter((term) =>
              value.toLowerCase().includes(term.toLowerCase()),
            ).length
          : 0)
      )
    }, 0) ?? 0
  const sorted = [...filtered].sort((a, b) => {
    if (!query.sort && relevance) {
      const difference = score(b) - score(a)
      if (difference) return difference
    }
    if (query.sort) {
      const dir = query.sort.dir === 'desc' ? -1 : 1
      const va = extractSortValue(a, query.sort.field)
      const vb = extractSortValue(b, query.sort.field)
      const aMissing = va === null || va === undefined || va === ''
      const bMissing = vb === null || vb === undefined || vb === ''
      if (aMissing && !bMissing) return 1
      if (!aMissing && bMissing) return -1
      if (!aMissing && !bMissing && va !== vb) {
        return (va < vb ? -1 : 1) * dir
      }
    } else {
      const ca = colOrder.get(a.collection) ?? 0
      const cb = colOrder.get(b.collection) ?? 0
      if (ca !== cb) return ca - cb
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const total = sorted.length
  const offset = Math.max(0, query.offset ?? 0)
  const items =
    typeof query.limit === 'number' && query.limit >= 0
      ? sorted.slice(offset, offset + query.limit)
      : sorted.slice(offset)

  return { items, total }
}

interface CachedFile {
  mtimeMs: number
  record: IndexedDocumentRecord
}

function readOnlyError(): never {
  throw new CmsError(
    'Markdown storage is read-only. Create, update, and delete operations are not permitted.',
    'FORBIDDEN',
  )
}

/**
 * Create a read-only `StorageAdapter` backed by `.md` files with YAML
 * frontmatter.
 */
export function createMarkdownStorage(
  options: MarkdownStorageOptions = {},
): StorageAdapter {
  const bodyField = options.bodyField ?? 'body'
  const defaultPublished = options.defaultPublished ?? true
  const recursive = options.recursive ?? false
  const cache = new Map<string, CachedFile>()

  let fsMod: typeof NodeFs | null = null
  let pathMod: typeof NodePath | null = null

  async function ensureNode(): Promise<{
    fs: typeof NodeFs
    path: typeof NodePath
  }> {
    if (!fsMod || !pathMod) {
      const [fs, path] = await Promise.all([
        nodeImport<typeof NodeFs>('node:fs'),
        nodeImport<typeof NodePath>('node:path'),
      ])
      fsMod = fs
      pathMod = path
    }
    return { fs: fsMod, path: pathMod }
  }

  function resolvePath(
    path: typeof NodePath,
    value: string | (() => string),
  ): string {
    const raw = typeof value === 'function' ? value() : value
    return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw)
  }

  function hasTopLevelMarkdown(fs: typeof NodeFs, dir: string): boolean {
    try {
      return fs.readdirSync(dir).some((entry) => entry.endsWith('.md'))
    } catch {
      return false
    }
  }

  function resolveCollectionDir(
    fs: typeof NodeFs,
    path: typeof NodePath,
    collection: string,
  ): string | null {
    const explicit = options.collections?.[collection]
    if (explicit) {
      const dir = resolvePath(path, explicit)
      return fs.existsSync(dir) ? dir : null
    }
    const baseDir = resolvePath(
      path,
      options.dir ?? (() => `${process.cwd()}/content`),
    )
    if (!fs.existsSync(baseDir)) return null
    const exactSub = path.join(baseDir, collection)
    if (fs.existsSync(exactSub) && fs.statSync(exactSub).isDirectory()) {
      return exactSub
    }
    const pluralSub = path.join(baseDir, `${collection}s`)
    if (fs.existsSync(pluralSub) && fs.statSync(pluralSub).isDirectory()) {
      return pluralSub
    }
    if (
      fs.statSync(baseDir).isDirectory() &&
      (hasTopLevelMarkdown(fs, baseDir) || recursive)
    ) {
      return baseDir
    }
    return null
  }

  async function loadCollectionRecords(
    collection: string,
  ): Promise<Array<IndexedDocumentRecord>> {
    const { fs, path } = await ensureNode()
    const dir = resolveCollectionDir(fs, path, collection)
    if (!dir) return []

    const records: Array<IndexedDocumentRecord> = []
    const walk = (current: string, prefix: string) => {
      const entries = fs.readdirSync(current).sort()
      for (const entry of entries) {
        const full = path.join(current, entry)
        const stat = fs.statSync(full)
        if (stat.isDirectory()) {
          if (recursive) walk(full, `${prefix}${entry}/`)
          continue
        }
        if (!entry.endsWith('.md')) continue
        const id = `${prefix}${entry.slice(0, -3)}`
        const cacheKey = `${collection}\0${full}`
        const mtimeMs = stat.mtimeMs
        const cached = cache.get(cacheKey)
        if (cached && cached.mtimeMs === mtimeMs) {
          records.push(cached.record)
          continue
        }
        const text = fs.readFileSync(full, 'utf8')
        const doc: Doc = parseMarkdownDoc(text, bodyField)
        if (doc.published === undefined) {
          doc.published = defaultPublished
        }
        const updatedAt =
          typeof doc._updatedAt === 'string' && doc._updatedAt
            ? doc._updatedAt
            : stat.mtime.toISOString()
        const index = indexForMarkdownDoc(collection, id, doc)
        const record: IndexedDocumentRecord = {
          collection,
          id,
          doc,
          updatedAt,
          ...index,
        }
        cache.set(cacheKey, { mtimeMs, record })
        records.push(record)
      }
    }
    walk(dir, '')
    return records
  }

  function knownCollections(): Array<string> {
    const names = new Set<string>(Object.keys(options.collections ?? {}))
    try {
      for (const name of Object.keys(getCmsConfig().collections)) {
        names.add(name)
      }
    } catch {
      // no registered config
    }
    return Array.from(names)
  }

  const ops: StorageOps = {
    async getDocument(collection, id) {
      const records = await loadCollectionRecords(collection)
      return records.find((r) => r.id === id) ?? null
    },
    async getDocuments(collection, ids) {
      if (ids.length === 0) return []
      const records = await loadCollectionRecords(collection)
      const byId = new Map(records.map((r) => [r.id, r]))
      const out: Array<IndexedDocumentRecord> = []
      for (const id of ids) {
        const found = byId.get(id)
        if (found) out.push(found)
      }
      return out
    },
    async findDocumentsBySlug(collection, slug) {
      const clean = slug.replace(/^\/+/, '')
      if (!clean) return []
      const records = await loadCollectionRecords(collection)
      return records.filter((r) => r.slug === clean)
    },
    async queryDocuments(query) {
      const all: Array<IndexedDocumentRecord> = []
      for (const col of query.collections) {
        const records = await loadCollectionRecords(col)
        all.push(...records)
      }
      return evaluateStorageQuery(all, query)
    },
    async count(collection, filter = {}) {
      return (
        await ops.queryDocuments({ ...filter, collections: [collection] })
      ).total
    },
    async groupBy(collection, field, filter = {}) {
      return groupRecords(
        (await ops.queryDocuments({ ...filter, collections: [collection] }))
          .items,
        field,
      )
    },
    async findDueScheduled() {
      return []
    },
    async findDueUnpublish() {
      return []
    },
    async putDocument() {
      return readOnlyError()
    },
    async deleteDocument() {
      return readOnlyError()
    },
    async getPending() {
      return null
    },
    async getPendingFor() {
      return null
    },
    async listPending() {
      return []
    },
    async listPendingCreates() {
      return []
    },
    async putPending() {
      return readOnlyError()
    },
    async deletePending() {
      return readOnlyError()
    },
    async deletePendingFor() {
      return readOnlyError()
    },
    async listRevisions() {
      return []
    },
    async maxRevision() {
      return 0
    },
    async insertRevision() {
      return readOnlyError()
    },
    async listAudit() {
      return []
    },
    async insertAudit() {
      return readOnlyError()
    },
    async getMedia() {
      return null
    },
    async listMedia() {
      return { items: [], total: 0 }
    },
    async putMedia() {
      return readOnlyError()
    },
    async deleteMedia() {
      return readOnlyError()
    },
    async findDocumentsContaining(needle, limit = 50) {
      if (!needle) return []
      const out: Array<{ collection: string; id: string }> = []
      for (const col of knownCollections()) {
        const records = await loadCollectionRecords(col)
        for (const r of records) {
          if (JSON.stringify(r.doc).includes(needle)) {
            out.push({ collection: r.collection, id: r.id })
            if (out.length >= limit) return out
          }
        }
      }
      return out
    },
    async getApiKeyByHash() {
      return null
    },
    async listApiKeys() {
      return []
    },
    async putApiKey() {
      return readOnlyError()
    },
    async listUserRoleMappings() {
      return []
    },
    async getUserRoleMappingByUserId() {
      return null
    },
    async getUserRoleMappingByEmail() {
      return null
    },
    async putUserRoleMapping() {
      return readOnlyError()
    },
    async deleteUserRoleMapping() {
      return readOnlyError()
    },
    async getAuthUserById() {
      return null
    },
    async getAuthUserByEmail() {
      return null
    },
    async getAuthUserByInviteTokenHash() {
      return null
    },
    async listAuthUsers() {
      return []
    },
    async putAuthUser() {
      return readOnlyError()
    },
    async getMeta(key) {
      return key === 'seeded' ? '1' : null
    },
    async setMeta(key) {
      if (key === 'seeded') return
      return readOnlyError()
    },
  }

  return {
    version: 1,
    name: 'markdown',
    readOnly: true,
    ...ops,
    async init() {
      await ensureNode()
    },
    async transaction(fn) {
      return fn(ops)
    },
    async close() {
      cache.clear()
    },
  }
}

/** @deprecated Use `createMarkdownStorage`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const markdownStorage = createMarkdownStorage
