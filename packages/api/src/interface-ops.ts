import { z } from 'zod'
import {
  getCmsConfig,
  interfaceDefinitionSchema,
  interfaceInputSchema,
  interfaceStateSchema,
} from '@tanstack/cms-core'
import type { CmsOpContext, InterfaceDefinition } from '@tanstack/cms-core'
import {
  CmsError,
  canReadCollection,
  createInterfaceQuery,
  interfaceDriver,
  executeInterface,
  listInterfaces,
  getInterfaceEditor,
  getInterfaceMetadata,
  submitInterface,
  readInterface,
  dispatchInterfaceEvent,
  previewInterfaceEvent,
  refreshInterfaceComponents,
  getInterfaceScheduleStatus,
  setInterfaceSchedulePaused,
  refreshInterfaceSnapshot,
  interfaceCollectionName,
} from '@tanstack/cms-core/server'
import { loadTanstackAi } from './ai'
import { requireTextAdapter } from './ai'

const ref = z.object({ id: z.string().regex(/^[a-z][a-z0-9-]{0,99}$/) })
const readInput = ref.extend({
  kind: z.enum(['page', 'report']),
  state: interfaceStateSchema.default({}),
})
export const interfaceOps = {
  refreshInterfaceComponents: {
    method: 'POST' as const,
    access: 'content.read' as const,
    description:
      'Refresh the components affected by an authorized collection event; definition changes cause a full refresh.',
    input: readInput.extend({
      expectedRevision: z.number().int().min(1),
      componentIds: z.array(z.string().max(64)).min(1).max(100),
    }),
    run: refreshInterfaceComponents,
  },
  getInterfaceScheduleStatus: {
    method: 'GET' as const,
    access: 'settings.manage' as const,
    description:
      'Read the approved snapshot schedule, next run, last revision, and failures.',
    input: ref,
    run: (data: { id: string }, ctx: CmsOpContext) =>
      getInterfaceScheduleStatus(data.id, ctx),
  },
  setInterfaceSchedulePaused: {
    method: 'POST' as const,
    access: 'settings.manage' as const,
    description: 'Pause or resume an approved snapshot schedule immediately.',
    input: ref.extend({
      paused: z.boolean(),
      expectedRevision: z.number().int().min(1),
    }),
    run: setInterfaceSchedulePaused,
  },
  refreshInterfaceSnapshot: {
    method: 'POST' as const,
    access: 'settings.manage' as const,
    description:
      'Publish a new snapshot revision using the currently approved definition; blocked by pending edits.',
    input: ref,
    run: (data: { id: string }, ctx: CmsOpContext) =>
      refreshInterfaceSnapshot(data.id, ctx),
  },
  getInterfaceMetadata: {
    method: 'GET' as const,
    access: 'content.read' as const,
    description:
      'Resolve a published interface URL without executing its sources; invisible interfaces return null.',
    input: ref.extend({ kind: z.enum(['page', 'report']) }),
    run: (data: { id: string; kind: 'page' | 'report' }, ctx: CmsOpContext) =>
      getInterfaceMetadata(data.id, data.kind, ctx),
  },
  previewInterfaceEvent: {
    method: 'POST' as const,
    access: 'settings.manage' as const,
    description: 'Test draft button behavior without staging content writes.',
    input: z.object({
      definition: interfaceDefinitionSchema,
      componentId: z.string().max(64),
      state: interfaceStateSchema.default({}),
      event: z
        .json()
        .refine((v) => JSON.stringify(v).length <= 16000)
        .default({}),
    }),
    run: previewInterfaceEvent,
  },
  listInterfaces: {
    method: 'GET' as const,
    access: 'content.read' as const,
    description: 'List saved code-mode pages and reports.',
    input: z.object({}),
    run: (_: unknown, ctx: CmsOpContext) => listInterfaces(ctx),
  },
  getInterfaceEditor: {
    method: 'GET' as const,
    access: 'settings.manage' as const,
    description: 'Load the latest interface definition and review version.',
    input: ref,
    run: (data: z.infer<typeof ref>, ctx: CmsOpContext) =>
      getInterfaceEditor(data.id, ctx),
  },
  previewInterface: {
    method: 'POST' as const,
    access: 'settings.manage' as const,
    description: 'Execute an interface draft without saving or publishing.',
    input: z.object({
      definition: interfaceDefinitionSchema,
      state: interfaceStateSchema.default({}),
    }),
    run: async (
      data: {
        definition: InterfaceDefinition
        state: z.infer<typeof interfaceStateSchema>
      },
      ctx: CmsOpContext,
    ) => {
      if (!ctx.session.isAdmin || ctx.session.scope?.collections)
        throw new CmsError(
          'An unscoped administrator is required.',
          'FORBIDDEN',
        )
      return (await executeInterface(data.definition, data.state, ctx)).result
    },
  },
  submitInterface: {
    method: 'POST' as const,
    access: 'settings.manage' as const,
    description:
      'Stage a page/report definition for publication through CMS review.',
    input: interfaceInputSchema,
    run: submitInterface,
  },
  readInterface: {
    method: 'POST' as const,
    access: 'content.read' as const,
    description:
      'Render a published interface under the viewer’s current permissions.',
    input: readInput,
    run: (data: z.infer<typeof readInput>, ctx: CmsOpContext) =>
      readInterface(data.id, data.kind, data.state, ctx),
  },
  dispatchInterfaceEvent: {
    method: 'POST' as const,
    access: 'content.read' as const,
    description:
      'Run a published button handler. Content writes are staged for review.',
    input: readInput.extend({
      componentId: z.string().max(64),
      event: z
        .json()
        .refine((v) => JSON.stringify(v).length <= 16000)
        .default({}),
      expectedRevision: z.number().int().min(1),
    }),
    run: dispatchInterfaceEvent,
  },
  generateInterface: {
    method: 'POST' as const,
    access: 'agent.use' as const,
    description:
      'Design or revise a persistent interface using code mode; returns a preview without saving.',
    input: z.object({
      prompt: z.string().trim().min(1).max(8000),
      definition: interfaceDefinitionSchema.optional(),
    }),
    run: async (
      data: { prompt: string; definition?: InterfaceDefinition },
      ctx: CmsOpContext,
    ) => {
      if (!ctx.session.isAdmin || ctx.session.scope?.collections)
        throw new CmsError(
          'An unscoped administrator is required.',
          'FORBIDDEN',
        )
      interfaceCollectionName()
      const adapter = await requireTextAdapter('The interface builder')
      const { chat, toolDefinition, maxIterations } = await loadTanstackAi()
      const { createCodeMode } = await import('@tanstack/ai-code-mode')
      let candidate: InterfaceDefinition | undefined
      const query = createInterfaceQuery(ctx)
      const queryTool = toolDefinition({
        name: 'query_interface_data',
        description:
          'Query CMS records to inspect available data. Returned items are already authorized and redacted.',
        inputSchema: z.object({
          collection: z.string(),
          where: z.record(z.string(), z.json()).optional(),
          limit: z.number().int().min(1).max(100).default(20),
        }),
      }).server(query)
      const setTool = toolDefinition({
        name: 'set_interface_definition',
        description:
          'Set the complete interface definition and test its saved data sources. This never saves or publishes.',
        inputSchema: interfaceDefinitionSchema,
      }).server(async (value) => {
        const parsed = interfaceDefinitionSchema.parse(value)
        const preview = await executeInterface(parsed, {}, ctx)
        candidate = parsed
        return { valid: true, components: preview.result.nodes.length }
      })
      const codeMode = createCodeMode({
        // Core types the driver structurally (it never imports the isolate
        // package); narrow to code-mode's own driver type at the boundary.
        driver: (await interfaceDriver()) as Parameters<
          typeof createCodeMode
        >[0]['driver'],
        tools: [queryTool, setTool],
        timeout: 15000,
        memoryLimit: 64,
      })
      const collections = Object.values(getCmsConfig().collections)
        .filter(
          (c) =>
            c.name !== interfaceCollectionName() &&
            canReadCollection(ctx.access, c.name),
        )
        .map((c) => ({
          name: c.name,
          label: c.label,
          fields: c.fields.map((f) => ({
            name: f.name,
            type: f.type,
            fields: f.fields,
          })),
        }))
      const { text: reply } = await chat({
        adapter,
        tools: [codeMode.tool],
        agentLoopStrategy: maxIterations(8),
        stream: false,
        messages: [{ role: 'user', content: data.prompt }],
        systemPrompts: [
          codeMode.systemPrompt,
          `Design a reusable CMS interface. Collections: ${JSON.stringify(collections)}. Existing definition: ${JSON.stringify(data.definition ?? null)}.
Use external_set_interface_definition inside execute_typescript to set the complete definition. The format is {version:1, initialState:{}, nodes:[{id,type,props:{},children:[],dataSource?:string,handlers?:{onPress:string}}],rootIds:[id]}.
Types: stack (gap), grid (columns), card (title), text (content), markdown (content), metric (label,value), table (columns:[{key,label}],rows:[objects],selectionKey?:state key), chart (title,xKey,yKey,data:[objects]), input (label,stateKey), select (label,stateKey,options:[{value,label}]), button (label).
dataSource is stored TypeScript with await cms_query({collection,where?,sort?,limit?,offset?}) returning {items,total}. It MUST return a props object. state contains current input/filter/selection values. Use dataSource for ALL record data; never embed queried record values in static props. No imports, network, filesystem, DOM, or React code. Components with children must be stack/grid/card.
Input/select change state and rerun sources. Table selectionKey stores the selected row id in state. An onPress handler receives state and event; return {state?:object,message?:string}. Read via cms_query. To propose an edit use cms_stage_update({collection,id,patch,expectedRevision}); this stages for human review and never commits directly. A refresh button can return {}. Choose stable IDs and preserve existing components unless asked to change them.
Create the interface, validate it with external_set_interface_definition, then briefly describe the result. No publication tool is available.`,
        ],
      })
      if (!candidate)
        throw new CmsError(
          'The model did not produce a valid interface. Try a more specific request.',
          'VALIDATION_FAILED',
        )
      return {
        reply,
        definition: candidate,
        result: (await executeInterface(candidate, {}, ctx)).result,
      }
    },
  },
}
