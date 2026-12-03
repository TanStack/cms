import { z } from 'zod'
import { defineCollection } from './lib/authoring.ts'
import type { JsonValue } from './schema'
import { parseCron } from './lib/cron.ts'
import type { EventHandlerContext, EventHandlerDefinition } from './events'

export const interfaceScheduleSchema = z
  .object({
    cron: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => {
        try {
          parseCron(value)
          return true
        } catch {
          return false
        }
      }, 'Use a valid five-field UTC cron expression.'),
  })
  .strict()

/** Register this handler set with a server-only callback to handleInterfaceScheduleEvent. */
export function interfaceScheduleHandlers(
  collection: string,
  run: (ctx: EventHandlerContext) => Promise<void>,
): Array<EventHandlerDefinition> {
  return [
    {
      id: `cms.interfaces.${collection}.tick`,
      on: 'cron',
      schedule: '* * * * *',
      run,
    },
    ...[
      'document.created',
      'document.updated',
      'document.published',
      'document.unpublished',
      'document.deleted',
    ].map((on) => ({
      id: `cms.interfaces.${collection}.${on}`,
      on,
      collection,
      run,
    })),
  ]
}

/** Persisted interfaces use a bounded component vocabulary, never browser code. */
export const interfaceComponentTypes = [
  'stack',
  'grid',
  'card',
  'text',
  'markdown',
  'metric',
  'table',
  'chart',
  'input',
  'select',
  'button',
] as const
const name = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
const code = z.string().trim().min(1).max(16000)
export const interfaceStateSchema = z
  .record(z.string().max(64), z.json())
  .refine((v) => JSON.stringify(v).length <= 16000, 'State is too large.')
const props = z.record(z.string().max(64), z.json())
export const interfaceNodeSchema = z
  .object({
    id: name,
    type: z.enum(interfaceComponentTypes),
    props: props.default({}),
    children: z.array(name).max(100).default([]),
    dataSource: code.optional(),
    handlers: z.object({ onPress: code.optional() }).strict().optional(),
  })
  .strict()
export const interfaceDefinitionSchema = z
  .object({
    version: z.literal(1),
    initialState: interfaceStateSchema.default({}),
    nodes: z.array(interfaceNodeSchema).min(1).max(100),
    rootIds: z.array(name).min(1).max(100),
  })
  .strict()
  .superRefine((value, ctx) => {
    const error = (message: string) => ctx.addIssue({ code: 'custom', message })
    if (JSON.stringify(value).length > 256000) error('Definition is too large.')
    const nodes = new Map(value.nodes.map((n) => [n.id, n]))
    if (nodes.size !== value.nodes.length)
      error('Component IDs must be unique.')
    const visited = new Set<string>()
    function visit(id: string, depth: number) {
      if (depth > 12) return error('Component nesting exceeds 12 levels.')
      if (visited.has(id))
        return error(`Component ${id} has multiple parents or a cycle.`)
      visited.add(id)
      const node = nodes.get(id)
      if (!node) return error(`Unknown component: ${id}.`)
      for (const child of node.children) visit(child, depth + 1)
      if (node.type === 'button' && !node.handlers?.onPress)
        error(`Button ${id} needs an onPress handler.`)
      if (
        !['stack', 'grid', 'card'].includes(node.type) &&
        node.children.length
      )
        error(`Component ${id} cannot contain children.`)
    }
    for (const id of value.rootIds) visit(id, 1)
    if (visited.size !== nodes.size)
      error('Every component must be reachable from a root.')
  })
export type InterfaceDefinition = z.infer<typeof interfaceDefinitionSchema>
export type InterfaceNode = z.infer<typeof interfaceNodeSchema>
export type InterfaceState = Record<string, JsonValue>
export interface InterfaceResult {
  nodes: Array<InterfaceNode>
  rootIds: Array<string>
  state: InterfaceState
  generatedAt: string
  /** Component ID -> collections actually read during this execution. */
  subscriptions?: Record<string, Array<string>>
}

/** A host-exposed function the sandboxed code may call (an isolate binding). */
export interface IsolateBinding {
  name: string
  description: string
  inputSchema: unknown
  execute: (args: any) => Promise<unknown> | unknown
}

/** One throwaway sandbox execution context (see `@tanstack/ai-isolate-quickjs`). */
export interface IsolateContext {
  execute: (code: string) => Promise<{
    success: boolean
    value?: unknown
    error?: { message?: string }
  }>
  dispose: () => Promise<void>
}

/** Creates isolated contexts to run untrusted interface code (QuickJS, …). */
export interface IsolateDriver {
  createContext: (options: {
    bindings: Record<string, IsolateBinding>
    timeout?: number
    memoryLimit?: number
  }) => Promise<IsolateContext> | IsolateContext
}

/**
 * The sandbox + TypeScript-stripping runtime that executes code-mode
 * interfaces. Injected via `defineCms({ interfaces: { collection, runtime } })`
 * so core never imports the (heavy, WASM) isolate/code-mode packages itself —
 * use `quickjsInterfaceRuntime()` from `@tanstack/cms-core/interfaces-quickjs`.
 */
export interface InterfaceRuntime {
  createDriver: () => Promise<IsolateDriver> | IsolateDriver
  stripTypeScript: (code: string) => Promise<string>
}

/**
 * An `InterfaceRuntime`, or a (server-only) provider that returns one. Use the
 * provider form when the config is also imported on the client (e.g. a TanStack
 * Start admin) so the QuickJS/code-mode packages stay out of the client bundle:
 * `runtime: createServerOnlyFn(async () => (await import('@tanstack/cms-core/interfaces-quickjs')).quickjsInterfaceRuntime())`.
 */
export type InterfaceRuntimeInput =
  | InterfaceRuntime
  | (() => InterfaceRuntime | Promise<InterfaceRuntime>)
export const interfaceInputSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,99}$/),
    title: z.string().trim().min(1).max(150),
    kind: z.enum(['page', 'report']),
    mode: z.enum(['live', 'snapshot']),
    definition: interfaceDefinitionSchema,
    expectedRevision: z.number().int().min(0),
    expectedPendingVersion: z.number().int().min(0),
    schedule: interfaceScheduleSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => v.kind !== 'page' || v.mode === 'live', {
    message: 'Pages use live mode.',
  })
  .refine(
    (v) => !v.schedule || (v.kind === 'report' && v.mode === 'snapshot'),
    { message: 'Only snapshot reports can have schedules.' },
  )

/** Add this collection and configure `interfaces.collection` to enable the API. */
export function defineInterfaceCollection(collectionName = 'interfaces') {
  return defineCollection({
    name: collectionName,
    label: 'Pages and reports',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      {
        name: 'kind',
        label: 'Kind',
        type: 'select',
        options: ['page', 'report'],
      },
      {
        name: 'mode',
        label: 'Data',
        type: 'select',
        options: ['live', 'snapshot'],
      },
      {
        name: 'definition',
        label: 'Interface definition',
        type: 'json',
        validate: (value) => {
          const parsed = interfaceDefinitionSchema.safeParse(value)
          return parsed.success
            ? undefined
            : (parsed.error.issues[0]?.message ?? 'Invalid interface.')
        },
      },
      // The payload is private storage metadata, accessible only via the runtime.
      {
        name: 'schedule',
        label: 'Snapshot schedule (UTC)',
        type: 'json',
        required: false,
        defaultValue: null,
        validate: (value) =>
          value == null || interfaceScheduleSchema.safeParse(value).success
            ? undefined
            : 'Invalid snapshot schedule.',
      },
      {
        name: 'scheduleOwner',
        label: 'Schedule owner',
        type: 'text',
        required: false,
        access: { write: ['admin'] },
      },
      {
        name: 'snapshotRunKey',
        label: 'Snapshot run receipt',
        type: 'text',
        required: false,
        access: { write: ['admin'] },
      },
      {
        name: 'snapshotRef',
        label: 'Snapshot reference',
        type: 'text',
        required: false,
        access: { write: ['admin'] },
      },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
    access: {
      read: ['admin', 'editor', 'viewer'],
      write: ['admin'],
      publish: ['admin'],
      delete: ['admin'],
    },
    path: (doc, id) => `/${doc.kind === 'report' ? 'r' : 'p'}/${id}`,
  })
}
