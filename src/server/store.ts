/**
 * Shared content store + domain operations for the CMS.
 *
 * One JSON file holds three things:
 *   - documents: the committed content, per collection
 *   - pending:   agent-proposed writes awaiting human approval (the review gate)
 *   - audit:     a log of everything that was approved/rejected (the audit trail)
 *
 * Every agent surface (the in-app content agent, the HTTP MCP server, the
 * in-page WebMCP tools) proposes writes through `stageWrite`, so they all land
 * in the same review queue governed by the same approval. That is the concept
 * doc's governance thesis: "AI drafts flow through the same approval queues and
 * audit trails as human work."
 *
 * ponytail: single JSON file, write-through, atomic rename. No DB, no new dep.
 * SQLite/libsql is the product's real default; swap this module for it and the
 * ops below keep their signatures. Single-process only.
 *
 * Server-only.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { collections, emptyDoc, schemaFor } from '@/collections'
import type { Doc } from '@/collections'

const DATA_FILE = join(process.cwd(), '.data', 'cms.json')

export type WriteType = 'create' | 'update'

export interface Pending {
  id: string
  collection: string
  docId: string
  type: WriteType
  before: Doc | null
  after: Doc
  actor: string
  instruction?: string
  createdAt: string
}

export interface AuditEntry {
  id: string
  collection: string
  docId: string
  type: WriteType
  actor: string
  decision: 'approved' | 'rejected'
  at: string
}

interface Store {
  documents: Record<string, Record<string, Doc>>
  pending: Record<string, Pending>
  audit: Array<AuditEntry>
}

function seed(): Store {
  return {
    documents: {
      page: {
        home: {
          title: 'Welcome',
          slug: '/',
          hero: '',
          blocks: [
            {
              _type: 'hero',
              heading: 'Welcome',
              subheading: 'Edit this page — or ask the agent to.',
              image: '',
            },
            {
              _type: 'richText',
              markdown:
                'This is the home page. Content is built from **blocks** you can reorder, edit, and let an agent rewrite in place.',
            },
          ],
          published: true,
        },
        about: {
          title: 'About us',
          slug: '/about',
          hero: '',
          blocks: [
            {
              _type: 'richText',
              markdown: 'A short, boring about page waiting for a rewrite.',
            },
          ],
          published: false,
        },
      },
      post: {
        'hello-world': {
          title: 'Hello world',
          author: 'Jane',
          excerpt: 'Our first post.',
          body: 'There is not much here yet.',
          published: true,
        },
      },
    },
    pending: {},
    audit: [],
  }
}

function load(): Store {
  try {
    const parsed = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as Partial<Store>
    return migrate({
      documents: parsed.documents ?? seed().documents,
      pending: parsed.pending ?? {},
      audit: parsed.audit ?? [],
    })
  } catch {
    const initial = seed()
    persist(initial)
    return initial
  }
}

/**
 * Bring old docs forward to the current schema. Pages used to store a plain
 * `body` string; now the body is a `blocks` array. Convert body -> one
 * richText block so existing content isn't lost when the model changes.
 */
function migrate(store: Store): Store {
  for (const doc of Object.values(store.documents.page ?? {})) {
    if (!Array.isArray((doc as Doc).blocks)) {
      const body = (doc as Doc).body
      ;(doc as Doc).blocks =
        typeof body === 'string' && body
          ? [{ _type: 'richText', markdown: body }]
          : []
    }
    delete (doc as Doc).body
    if (typeof (doc as Doc).hero !== 'string') (doc as Doc).hero = ''
  }
  return store
}

function persist(store: Store) {
  mkdirSync(dirname(DATA_FILE), { recursive: true })
  const tmp = `${DATA_FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(store, null, 2))
  renameSync(tmp, DATA_FILE)
}

// --- Reads -----------------------------------------------------------------

export interface DocSummary {
  id: string
  collection: string
  title: string
  published: boolean
  pending: boolean
}

export function listCollectionsMeta() {
  return Object.values(collections).map((c) => ({
    name: c.name,
    label: c.label,
    fields: c.fields,
  }))
}

export function listDocuments(collectionName?: string): Array<DocSummary> {
  const store = load()
  const names = collectionName ? [collectionName] : Object.keys(collections)
  const out: Array<DocSummary> = []
  for (const name of names) {
    const collection = collections[name]
    if (!collection) continue
    const docs = store.documents[name] ?? {}
    for (const [id, doc] of Object.entries(docs)) {
      out.push({
        id,
        collection: name,
        title: String(doc[collection.titleField] ?? id),
        published: Boolean(doc.published),
        pending: false,
      })
    }
    // Surface pending creates so agents and the UI see them as drafts.
    for (const p of Object.values(store.pending)) {
      if (p.collection === name && p.type === 'create' && !docs[p.docId]) {
        out.push({
          id: p.docId,
          collection: name,
          title: String(p.after[collection.titleField] ?? p.docId),
          published: Boolean(p.after.published),
          pending: true,
        })
      }
    }
  }
  return out
}

export function readDocument(collectionName: string, id: string): Doc | null {
  const store = load()
  return store.documents[collectionName]?.[id] ?? null
}

export function getStore(): Store {
  return load()
}

// --- Writes (staged through the review gate) -------------------------------

export class CmsError extends Error {}

/**
 * Validate and stage a write. Nothing touches `documents` until a human
 * approves. Returns the pending record (including a before/after for diffing).
 */
export function stageWrite(args: {
  collection: string
  docId: string
  type: WriteType
  doc: Record<string, unknown>
  actor: string
  instruction?: string
}): Pending {
  const collection = collections[args.collection]
  if (!collection) throw new CmsError(`Unknown collection: ${args.collection}`)

  const parsed = schemaFor(collection).safeParse({
    ...emptyDoc(collection),
    ...args.doc,
  })
  if (!parsed.success) {
    throw new CmsError(
      `Invalid ${args.collection} document: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
    )
  }

  const store = load()
  const before = store.documents[args.collection]?.[args.docId] ?? null
  const type: WriteType = before ? 'update' : 'create'

  const pending: Pending = {
    id: randomUUID(),
    collection: args.collection,
    docId: args.docId,
    type,
    before,
    after: parsed.data as Doc,
    actor: args.actor,
    instruction: args.instruction,
    createdAt: new Date().toISOString(),
  }
  store.pending[pending.id] = pending
  persist(store)
  return pending
}

export function listPending(): Array<Pending> {
  return Object.values(load().pending).sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : -1,
  )
}

export function approve(pendingId: string): Pending {
  const store = load()
  const pending = store.pending[pendingId]
  if (!pending) throw new CmsError(`Unknown pending change: ${pendingId}`)
  store.documents[pending.collection] ??= {}
  store.documents[pending.collection][pending.docId] = pending.after
  delete store.pending[pendingId]
  store.audit.unshift({
    id: pending.id,
    collection: pending.collection,
    docId: pending.docId,
    type: pending.type,
    actor: pending.actor,
    decision: 'approved',
    at: new Date().toISOString(),
  })
  persist(store)
  return pending
}

export function reject(pendingId: string): Pending {
  const store = load()
  const pending = store.pending[pendingId]
  if (!pending) throw new CmsError(`Unknown pending change: ${pendingId}`)
  delete store.pending[pendingId]
  store.audit.unshift({
    id: pending.id,
    collection: pending.collection,
    docId: pending.docId,
    type: pending.type,
    actor: pending.actor,
    decision: 'rejected',
    at: new Date().toISOString(),
  })
  persist(store)
  return pending
}

/** Direct commit, bypassing the queue. Used only by the human inline editor. */
export function commitDocument(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
): Doc {
  const collection = collections[collectionName]
  if (!collection) throw new CmsError(`Unknown collection: ${collectionName}`)
  const parsed = schemaFor(collection).parse(doc) as Doc
  const store = load()
  store.documents[collectionName] ??= {}
  store.documents[collectionName][id] = parsed
  persist(store)
  return parsed
}

export function listAudit(): Array<AuditEntry> {
  return load().audit.slice(0, 50)
}
