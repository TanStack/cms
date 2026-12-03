import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { getCmsConfig } from '../config'
import { hasPermission, canAccessCollection } from '../lib/access'
import {
  interfaceDefinitionSchema,
  interfaceInputSchema,
  interfaceStateSchema,
} from '../interfaces'
import type {
  InterfaceDefinition,
  InterfaceResult,
  InterfaceRuntime,
  InterfaceState,
  IsolateDriver,
} from '../interfaces'
import type { CmsOpContext } from '../ops'
import type { Doc, JsonValue } from '../schema'
import { CmsError } from '../errors'
import { assertCollectionAccess } from './auth'
import { assertQueryableFields, redactDoc, protectWrite } from './access'
import { accessContext, systemContext } from './access-context'
import {
  searchAs,
  readDocumentWithPendingAs,
  stageWrite,
  listPending,
} from './store'
import { readCommittedAs } from './store/read'
import { schemaFor } from '../schema'
import { getStorage } from './storage'
import { nextCronRun } from '../lib/cron'

/** Interface runs need the caller's session, not a read context. */
type InterfaceOpContext = Omit<CmsOpContext, 'access'>

/** Reads whose access the caller checks against the session itself. */
const INTERFACE_READ = systemContext('interfaces: checked against the session')

function sessionRead(ctx: InterfaceOpContext, live = false) {
  return accessContext({ session: ctx.session, mode: live ? 'live' : 'edit' })
}

const queryInput = z
  .object({
    collection: z.string().min(1).max(64),
    where: z.record(z.string(), z.json()).optional(),
    sort: z
      .object({
        field: z.string().max(100),
        dir: z.enum(['asc', 'desc']).optional(),
      })
      .optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).max(10000).default(0),
  })
  .strict()
interface Source {
  collection: string
  id: string
  doc: Doc
}
interface Evidence {
  sources: Array<Source>
  collections: Array<string>
  queries: Array<z.infer<typeof queryInput>>
}
export function interfaceCollectionName() {
  const name = getCmsConfig().interfaces?.collection
  if (!name || !getCmsConfig().collections[name])
    throw new CmsError(
      'Persistent interfaces are not configured.',
      'NOT_CONFIGURED',
    )
  return name
}
function author(ctx: InterfaceOpContext) {
  if (
    !ctx.session.isAuthenticated ||
    !ctx.session.isAdmin ||
    ctx.session.scope?.collections
  )
    throw new CmsError(
      'Only an unscoped administrator can design interfaces.',
      'FORBIDDEN',
    )
}
function dataCollection(name: string, ctx: InterfaceOpContext) {
  if (name === interfaceCollectionName() || !getCmsConfig().collections[name])
    throw new CmsError('Unknown data collection.', 'BAD_REQUEST')
  assertCollectionAccess(ctx.session, name, 'read')
}
/** Tools close over the calling session; no database, network, or filesystem is exposed. */
export function createInterfaceQuery(
  ctx: InterfaceOpContext,
  evidence?: Evidence,
) {
  let calls = 0
  let rows = 0
  return async (input: unknown) => {
    if (++calls > 30)
      throw new CmsError('Interface query limit exceeded.', 'VALIDATION_FAILED')
    const q = queryInput.parse(input)
    dataCollection(q.collection, ctx)
    const result = await searchAs(sessionRead(ctx), q)
    rows += result.items.length
    if (rows > 2000)
      throw new CmsError('Interface row limit exceeded.', 'VALIDATION_FAILED')
    const items = result.items.map((row) => {
      const doc = redactDoc(q.collection, row.doc, ctx.session)
      evidence?.sources.push({ collection: q.collection, id: row.id, doc })
      return { ...doc, id: row.id }
    })
    evidence?.collections.push(q.collection)
    evidence?.queries.push(q)
    return { items, total: result.total }
  }
}
/** The injected interface runtime, or a `NOT_CONFIGURED` error naming the fix. */
async function interfaceRuntime(): Promise<InterfaceRuntime> {
  const provided = getCmsConfig().interfaces?.runtime
  if (!provided) {
    throw new CmsError(
      'Code-mode interfaces need a runtime. Add: ' +
        "import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'" +
        ' then `defineCms({ interfaces: { collection, runtime: quickjsInterfaceRuntime() } })`.',
      'NOT_CONFIGURED',
    )
  }
  // The provider form (server-only) keeps the QuickJS/code-mode packages out of
  // a client bundle the isomorphic config is also pulled into.
  return typeof provided === 'function' ? await provided() : provided
}

export async function interfaceDriver(): Promise<IsolateDriver> {
  return (await interfaceRuntime()).createDriver()
}
const jsonResult = z.record(z.string(), z.json())
/** Every run uses fresh isolates; persistence is the stored code, not a shared VM. */
export async function executeInterface(
  raw: unknown,
  stateInput: unknown,
  ctx: InterfaceOpContext,
  options?: { componentIds?: Array<string> },
): Promise<{ result: InterfaceResult; evidence: Evidence }> {
  const definition = interfaceDefinitionSchema.parse(raw)
  const state = interfaceStateSchema.parse({
    ...definition.initialState,
    ...interfaceStateSchema.parse(stateInput),
  })
  const evidence: Evidence = { sources: [], collections: [], queries: [] }
  const query = createInterfaceQuery(ctx, evidence)
  const nodes = []
  const subscriptions: Record<string, Array<string>> = {}
  const selected = options?.componentIds ? new Set(options.componentIds) : null
  const start = Date.now()
  for (const node of definition.nodes) {
    if (selected && !selected.has(node.id)) continue
    if (Date.now() - start > 15000)
      throw new CmsError('Interface execution timed out.', 'VALIDATION_FAILED')
    if (node.handlers?.onPress)
      await validateHandlerSyntax(node.handlers.onPress)
    const queryStart = evidence.queries.length
    const values = node.dataSource
      ? await executeCode(node.dataSource, state, ctx, query)
      : {}
    subscriptions[node.id] = [
      ...new Set(evidence.queries.slice(queryStart).map((q) => q.collection)),
    ]
    const computed = jsonResult.parse(values)
    const { dataSource: _, handlers, ...rest } = node
    nodes.push({
      ...rest,
      props: { ...node.props, ...computed },
      ...(handlers ? { handlers: { onPress: 'remote' } } : {}),
    })
  }
  const result = {
    nodes,
    rootIds: definition.rootIds,
    state,
    generatedAt: new Date().toISOString(),
    subscriptions,
  }
  if (JSON.stringify({ result, evidence }).length > 1000000)
    throw new CmsError('Interface result is too large.', 'VALIDATION_FAILED')
  return { result, evidence }
}
async function validateHandlerSyntax(code: string) {
  const runtime = await interfaceRuntime()
  const { stripTypeScript } = runtime
  const sandbox = await (
    await runtime.createDriver()
  ).createContext({ bindings: {}, timeout: 2000, memoryLimit: 32 })
  try {
    const js = await stripTypeScript(`async function action() { ${code}\n }`)
    const execution = await sandbox.execute(`${js}; return null`)
    if (!execution.success)
      throw new CmsError(
        execution.error?.message ?? 'Invalid button handler.',
        'VALIDATION_FAILED',
      )
  } finally {
    await sandbox.dispose()
  }
}
async function executeCode(
  code: string,
  state: InterfaceState,
  ctx: InterfaceOpContext,
  query: (input: unknown) => Promise<unknown>,
  event?: JsonValue,
  stageWrites = true,
) {
  const runtime = await interfaceRuntime()
  const { stripTypeScript } = runtime
  const driver = await runtime.createDriver()
  let bindingError: unknown
  let writes = 0
  const sandbox = await driver.createContext({
    timeout: 2000,
    memoryLimit: 32,
    bindings: {
      cms_query: {
        name: 'cms_query',
        description: 'Query authorized CMS records.',
        inputSchema: z.toJSONSchema(queryInput),
        execute: async (args) => {
          try {
            return await query(args)
          } catch (error) {
            bindingError = error
            throw error
          }
        },
      },
      ...(event !== undefined
        ? {
            cms_stage_update: {
              name: 'cms_stage_update',
              description: 'Stage an update for human approval.',
              inputSchema: {},
              execute: async (args: unknown) => {
                try {
                  if (++writes > 1)
                    throw new CmsError(
                      'One content change is allowed per interface action.',
                      'VALIDATION_FAILED',
                    )
                  const input = z
                    .object({
                      collection: z.string(),
                      id: z.string().min(1).max(150),
                      patch: z
                        .record(z.string(), z.json())
                        .refine((v) => JSON.stringify(v).length <= 16000),
                      expectedRevision: z.number().int().min(1),
                      expectedPendingVersion: z
                        .number()
                        .int()
                        .min(0)
                        .default(0),
                    })
                    .strict()
                    .parse(args)
                  dataCollection(input.collection, ctx)
                  if (!hasPermission(ctx.session, 'content.write'))
                    throw new CmsError(
                      'Content write access is required.',
                      'FORBIDDEN',
                    )
                  const before = await readCommittedAs(
                    INTERFACE_READ,
                    input.collection,
                    input.id,
                  )
                  if (!before)
                    throw new CmsError('Document not found.', 'NOT_FOUND')
                  assertCollectionAccess(
                    ctx.session,
                    input.collection,
                    'update',
                    before,
                  )
                  const next = protectWrite(
                    input.collection,
                    { ...before, ...input.patch },
                    before,
                    ctx.session,
                  )
                  if (!stageWrites) {
                    schemaFor(
                      getCmsConfig().collections[input.collection],
                    ).parse(next)
                    return {
                      preview: true,
                      staged: false,
                      message: 'This action will submit a change for review.',
                    }
                  }
                  const pending = await stageWrite({
                    collection: input.collection,
                    docId: input.id,
                    type: 'update',
                    doc: next,
                    actor: ctx.session.user?.id ?? ctx.actor,
                    source: 'review',
                    expectedRevision: input.expectedRevision,
                    expectedPendingVersion: input.expectedPendingVersion,
                    instruction: 'Interface button action',
                  })
                  return { pendingId: pending.id, staged: true }
                } catch (error) {
                  bindingError = error
                  throw error
                }
              },
            },
          }
        : {}),
    },
  })
  try {
    const js = await stripTypeScript(`async function run() { ${code}\n }`)
    const execution = await sandbox.execute(
      `const state = JSON.parse(${JSON.stringify(JSON.stringify(state))}); const event = JSON.parse(${JSON.stringify(JSON.stringify(event ?? null))}); ${js}; return await run()`,
    )
    if (bindingError) throw bindingError
    if (!execution.success)
      throw new CmsError(
        execution.error?.message ?? 'Interface execution failed.',
        'VALIDATION_FAILED',
      )
    return execution.value
  } finally {
    await sandbox.dispose()
  }
}

export async function listInterfaces(ctx: InterfaceOpContext) {
  const collection = interfaceCollectionName()
  assertCollectionAccess(ctx.session, collection, 'read')
  const docs = await searchAs(sessionRead(ctx, !ctx.session.isAdmin), {
    collection,
    limit: 500,
  })
  const items = docs.items.map(({ id, doc }) => ({
    id,
    title: String(doc.title),
    kind: String(doc.kind),
    mode: String(doc.mode),
    revision: Number(doc._revision),
    published: doc.published === true,
    schedule: doc.schedule ?? null,
  }))
  if (ctx.session.isAdmin && !ctx.session.scope?.collections) {
    for (const pending of await listPending()) {
      if (
        pending.collection === collection &&
        pending.type !== 'delete' &&
        !items.some((v) => v.id === pending.docId)
      )
        items.push({
          id: pending.docId,
          title: String(pending.after.title),
          kind: String(pending.after.kind),
          mode: String(pending.after.mode),
          revision: 0,
          published: false,
          schedule: pending.after.schedule ?? null,
        })
    }
  }
  return items
}
export async function getInterfaceEditor(id: string, ctx: InterfaceOpContext) {
  author(ctx)
  const collection = interfaceCollectionName()
  assertCollectionAccess(ctx.session, collection, 'read')
  const found = await readDocumentWithPendingAs(INTERFACE_READ, collection, id)
  if (!found.doc) throw new CmsError('Interface not found.', 'NOT_FOUND')
  return {
    id,
    title: String(found.doc.title),
    kind: z.enum(['page', 'report']).parse(found.doc.kind),
    mode: z.enum(['live', 'snapshot']).parse(found.doc.mode),
    definition: interfaceDefinitionSchema.parse(found.doc.definition),
    revision: Number(
      (await readCommittedAs(INTERFACE_READ, collection, id))?._revision ?? 0,
    ),
    pendingVersion: found.pendingVersion ?? 0,
    schedule: found.doc.schedule ?? null,
  }
}
/** A cheap, permission-aware lookup for routing alongside legacy content. */
export async function getInterfaceMetadata(
  id: string,
  kind: 'page' | 'report',
  ctx: InterfaceOpContext,
) {
  const collection = interfaceCollectionName()
  const config = getCmsConfig().collections[collection]
  if (!canAccessCollection(ctx.session, config, 'read')) return null
  const doc = await readCommittedAs(INTERFACE_READ, collection, id)
  if (
    !doc ||
    !doc.published ||
    doc.kind !== kind ||
    !canAccessCollection(ctx.session, config, 'read', doc)
  )
    return null
  return {
    id,
    kind,
    title: String(redactDoc(collection, doc, ctx.session).title ?? id),
    mode: z.enum(['live', 'snapshot']).parse(doc.mode),
    revision: Number(doc._revision),
  }
}
export async function submitInterface(
  input: z.infer<typeof interfaceInputSchema>,
  ctx: InterfaceOpContext,
) {
  author(ctx)
  const collection = interfaceCollectionName()
  const parsed = interfaceInputSchema.parse(input)
  if (parsed.schedule) {
    if (!getCmsConfig().interfaces?.scheduleSession)
      throw new CmsError(
        'Configure interfaces.scheduleSession before enabling schedules.',
        'NOT_CONFIGURED',
      )
    nextCronRun(parsed.schedule.cron, new Date())
  }
  const before = await readCommittedAs(INTERFACE_READ, collection, parsed.id)
  assertCollectionAccess(
    ctx.session,
    collection,
    before ? 'update' : 'create',
    before,
  )
  if (before && before.kind !== parsed.kind)
    throw new CmsError(
      'An interface cannot change its page/report kind.',
      'VALIDATION_FAILED',
    )
  // Avoid taking over an existing Markdown page or coffee report URL.
  const legacy = parsed.kind === 'page' ? 'page' : 'reports'
  if (
    getCmsConfig().collections[legacy] &&
    (await readCommittedAs(INTERFACE_READ, legacy, parsed.id))
  )
    throw new CmsError(
      'That URL is already used by existing content.',
      'CONFLICT',
    )
  const rendered = await executeInterface(parsed.definition, {}, ctx)
  if (
    parsed.mode === 'snapshot' &&
    rendered.evidence.collections.some(
      (name) =>
        typeof getCmsConfig().collections[name].access?.read === 'function',
    )
  )
    throw new CmsError(
      'Use live mode for collections with per-document read rules.',
      'VALIDATION_FAILED',
    )
  const snapshotRef =
    parsed.mode === 'snapshot' ? `cms:interface:snapshot:${randomUUID()}` : ''
  if (snapshotRef)
    await (await getStorage()).setMeta(snapshotRef, JSON.stringify(rendered))
  const pending = await stageWrite({
    collection,
    docId: parsed.id,
    type: before ? 'update' : 'create',
    doc: {
      title: parsed.title,
      kind: parsed.kind,
      mode: parsed.mode,
      definition: z.json().parse(JSON.parse(JSON.stringify(parsed.definition))),
      snapshotRef,
      schedule: parsed.schedule ?? null,
      scheduleOwner: parsed.schedule ? (ctx.session.user?.id ?? '') : '',
      snapshotRunKey: '',
      published: true,
    },
    source: 'review',
    actor: ctx.session.user?.id ?? ctx.actor,
    expectedRevision: parsed.expectedRevision,
    expectedPendingVersion: parsed.expectedPendingVersion,
    instruction: `Publish ${parsed.kind}: ${parsed.title}`,
  })
  return {
    pendingId: pending.id,
    pendingVersion: pending.version ?? 1,
    result: rendered.result,
  }
}
export async function refreshInterfaceComponents(
  input: {
    id: string
    kind: 'page' | 'report'
    state: InterfaceState
    expectedRevision: number
    componentIds: Array<string>
  },
  ctx: InterfaceOpContext,
) {
  const doc = await published(input.id, input.kind, ctx)
  if (doc.mode !== 'live' || doc._revision !== input.expectedRevision)
    return {
      partial: false,
      ...(await readInterface(input.id, input.kind, input.state, ctx)),
    }
  const definition = interfaceDefinitionSchema.parse(doc.definition)
  if (
    input.componentIds.some(
      (id) => !definition.nodes.some((node) => node.id === id),
    )
  )
    throw new CmsError('Unknown component.', 'BAD_REQUEST')
  return {
    partial: true,
    title: String(
      redactDoc(interfaceCollectionName(), doc, ctx.session).title ?? input.id,
    ),
    mode: 'live' as const,
    revision: Number(doc._revision),
    result: (
      await executeInterface(definition, input.state, ctx, {
        componentIds: input.componentIds,
      })
    ).result,
  }
}
async function published(id: string, kind: string, ctx: InterfaceOpContext) {
  const collection = interfaceCollectionName()
  assertCollectionAccess(ctx.session, collection, 'read')
  const doc = await readCommittedAs(INTERFACE_READ, collection, id)
  if (!doc || doc.published !== true || doc.kind !== kind)
    throw new CmsError('Interface not found.', 'NOT_FOUND')
  assertCollectionAccess(ctx.session, collection, 'read', doc)
  return doc
}
async function snapshotEvidence(evidence: Evidence, ctx: InterfaceOpContext) {
  for (const name of evidence.collections) {
    dataCollection(name, ctx)
    if (typeof getCmsConfig().collections[name].access?.read === 'function')
      throw new CmsError(
        'Use live mode for collections with per-document read rules.',
        'FORBIDDEN',
      )
  }
  for (const q of evidence.queries) {
    // Revalidate filtering/sorting with today's field rules, even for empty snapshots.
    await searchAs(sessionRead(ctx), { ...q, limit: 1 })
  }
  for (const source of evidence.sources) {
    const current = await readCommittedAs(
      INTERFACE_READ,
      source.collection,
      source.id,
    )
    if (!current)
      throw new CmsError(
        'A snapshot source is no longer accessible.',
        'FORBIDDEN',
      )
    assertCollectionAccess(ctx.session, source.collection, 'read', current)
    // A snapshot must not expose a field the viewer cannot currently read.
    const visible = redactDoc(source.collection, source.doc, ctx.session)
    if (JSON.stringify(visible) !== JSON.stringify(source.doc))
      throw new CmsError('Snapshot contains restricted fields.', 'FORBIDDEN')
    for (const field of Object.keys(source.doc)) {
      if (!field.startsWith('_'))
        assertQueryableFields(
          [source.collection],
          undefined,
          field,
          ctx.session,
        )
    }
  }
}
export async function readInterface(
  id: string,
  kind: 'page' | 'report',
  state: InterfaceState,
  ctx: InterfaceOpContext,
) {
  const doc = await published(id, kind, ctx)
  const title = String(
    redactDoc(interfaceCollectionName(), doc, ctx.session).title ?? id,
  )
  if (doc.mode === 'snapshot') {
    const raw =
      typeof doc.snapshotRef === 'string' &&
      /^cms:interface:snapshot:[a-f0-9-]{36}$/.test(doc.snapshotRef)
        ? await (await getStorage()).getMeta(doc.snapshotRef)
        : null
    const saved = raw
      ? (JSON.parse(raw) as { result: InterfaceResult; evidence: Evidence })
      : null
    if (!saved?.result || !saved.evidence)
      throw new CmsError(
        'Snapshot is missing. Submit a new revision.',
        'VALIDATION_FAILED',
      )
    await snapshotEvidence(saved.evidence, ctx)
    return {
      title,
      mode: 'snapshot' as const,
      revision: Number(doc._revision),
      result: saved.result,
    }
  }
  return {
    title,
    mode: 'live' as const,
    revision: Number(doc._revision),
    result: (await executeInterface(doc.definition, state, ctx)).result,
  }
}
export async function dispatchInterfaceEvent(
  input: {
    id: string
    kind: 'page' | 'report'
    componentId: string
    state: InterfaceState
    event: JsonValue
    expectedRevision: number
  },
  ctx: InterfaceOpContext,
) {
  const doc = await published(input.id, input.kind, ctx)
  if (doc.mode !== 'live')
    throw new CmsError('Snapshots are read-only.', 'FORBIDDEN')
  if (doc._revision !== input.expectedRevision)
    throw new CmsError(
      'Interface changed. Refresh before using this action.',
      'CONFLICT',
    )
  return runInterfaceEvent(
    doc.definition,
    input.componentId,
    input.state,
    input.event,
    ctx,
    true,
  )
}
export async function previewInterfaceEvent(
  input: {
    definition: InterfaceDefinition
    componentId: string
    state: InterfaceState
    event: JsonValue
  },
  ctx: InterfaceOpContext,
) {
  author(ctx)
  return runInterfaceEvent(
    input.definition,
    input.componentId,
    input.state,
    input.event,
    ctx,
    false,
  )
}
async function runInterfaceEvent(
  raw: unknown,
  componentId: string,
  stateInput: InterfaceState,
  event: JsonValue,
  ctx: InterfaceOpContext,
  stageWrites: boolean,
) {
  const definition = interfaceDefinitionSchema.parse(raw)
  const node = definition.nodes.find((n) => n.id === componentId)
  if (!node?.handlers?.onPress)
    throw new CmsError('Unknown interface action.', 'BAD_REQUEST')
  const state = interfaceStateSchema.parse({
    ...definition.initialState,
    ...stateInput,
  })
  const response = await executeCode(
    node.handlers.onPress,
    state,
    ctx,
    createInterfaceQuery(ctx),
    event,
    stageWrites,
  )
  const action = z
    .object({
      state: interfaceStateSchema.optional(),
      message: z.string().max(500).optional(),
    })
    .strict()
    .parse(response ?? {})
  return {
    message: action.message,
    result: (
      await executeInterface(definition, { ...state, ...action.state }, ctx)
    ).result,
  }
}
