/**
 * `@tanstack/cms-api` — the CMS operations, transport-agnostic.
 *
 * Every operation is a plain async function `(input, ctx) => output` plus a
 * zod input schema and a logical method. Transports adapt them:
 * - `@tanstack/cms-api/start` wraps each in a TanStack Start server function
 *   (type-safe, same-process — what `@tanstack/cms-ui-react` uses).
 * - `@tanstack/cms-api/http` exposes them as `POST|GET /api/ops/:name`
 *   (what `@tanstack/cms-client` and `@tanstack/cms-ui-vue` use).
 *
 * Operations:
 *   - inline single-document editor (listDocs, saveDoc, proposeEdit…)
 *   - the review queue (reviewSnapshot, approveChange, rejectChange)
 *   - the conversational content agent (agentChat)
 *
 * Server-only: imports the SQLite store via `@tanstack/cms-core/server`.
 */
import { chat, maxIterations } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { z } from 'zod'
import {
  aiBlocksSchema,
  blockTypeMap,
  blockTypes,
  emptyDoc,
  getCmsConfig,
  normalizeBlocks,
  scalarSchemaFor,
  schemaFor,
} from '@tanstack/cms-core'
import {
  approve,
  cmsTools,
  commitDocument,
  deleteDocument,
  getStore,
  listAudit,
  listPending,
  listRevisions,
  listTranslations,
  readDocument,
  reject,
  requireAdmin,
  resolveSession,
  restoreRevision,
} from '@tanstack/cms-core/server'
import { hasImageAi } from './images'
import type { AnyTextAdapter } from '@tanstack/ai'
import type { Block, Doc } from '@tanstack/cms-core'

/** What a transport passes in: the incoming request, when there is one. */
export interface CmsContext {
  request?: Request
}

export interface CmsOperation<TInput = unknown, TOutput = unknown> {
  /** Logical method: GET ops accept query params, POST ops a JSON body. */
  method: 'GET' | 'POST'
  description: string
  input: z.ZodType<TInput>
  run: (input: TInput, ctx: CmsContext) => Promise<TOutput>
}

const noInput = z.object({}).default({})
const docRef = z.object({ collection: z.string(), id: z.string() })
const restoreDocRevisionInput = docRef.extend({ revisionId: z.string() })
const saveDocInput = docRef.extend({ doc: z.record(z.string(), z.unknown()) })
const createDocInput = docRef.extend({
  doc: z.record(z.string(), z.unknown()).optional(),
})
const proposeEditInput = docRef.extend({
  instruction: z.string().min(1),
  current: z.record(z.string(), z.unknown()),
})
const approveChangeInput = z.object({
  id: z.string(),
  publish: z.boolean().optional(),
})
const rejectChangeInput = z.object({ id: z.string() })
const agentChatInput = z.object({
  messages: z
    .array(
      z.object({ role: z.enum(['user', 'assistant']), content: z.string() }),
    )
    .min(1),
})
const editPageBlocksInput = z.object({
  id: z.string(),
  collection: z.string().optional(),
  blocksField: z.string().optional(),
  instruction: z.string().min(1),
})
const editBlockWithAiInput = z.object({
  block: z.record(z.string(), z.unknown()),
  instruction: z.string().min(1),
  pageTitle: z.string().optional(),
})
const editFieldWithAiInput = z.object({
  fieldName: z.string(),
  fieldLabel: z.string(),
  fieldType: z.enum(['text', 'textarea', 'markdown']),
  currentValue: z.string(),
  instruction: z.string().min(1),
  contextTitle: z.string().optional(),
})
const savePageBlocksInput = z.object({
  id: z.string(),
  collection: z.string().optional(),
  blocksField: z.string().optional(),
  blocks: z.array(z.record(z.string(), z.unknown())),
})

// --- Auth session & AI capabilities ----------------------------------------

export function textAdapter(model: 'claude-sonnet-4-6'): AnyTextAdapter | null {
  try {
    const custom = (
      getCmsConfig() as {
        ai?: { textAdapter?: () => AnyTextAdapter | null }
      }
    ).ai?.textAdapter?.()
    if (custom) return custom
  } catch {
    // getCmsConfig() might not be registered yet
  }
  if (!process.env.ANTHROPIC_API_KEY) return null
  // oxlint-disable-next-line eslint-js/no-restricted-syntax -- widen concrete Anthropic adapter to AnyTextAdapter
  return anthropicText(model) as unknown as AnyTextAdapter
}

export function hasTextAi(): boolean {
  try {
    const custom = (
      getCmsConfig() as {
        ai?: { textAdapter?: () => AnyTextAdapter | null }
      }
    ).ai?.textAdapter?.()
    if (custom) return true
  } catch {
    // ignore
  }
  return Boolean(process.env.ANTHROPIC_API_KEY)
}

export async function resolveAuthSession(request?: Request) {
  const session = await resolveSession(request)
  return {
    ...session,
    ai: {
      text: hasTextAi(),
      image: hasImageAi(),
    },
  }
}

// --- Operation definitions --------------------------------------------------

const _ops = {
  getAuthSession: {
    method: 'GET',
    description: 'Current auth session plus AI capabilities.',
    input: noInput,
    run: async (_input: z.infer<typeof noInput>, ctx: CmsContext) =>
      resolveAuthSession(ctx.request),
  },

  listDocs: {
    method: 'GET',
    description: 'Full document store (admin).',
    input: noInput,
    run: async (_input: z.infer<typeof noInput>, _ctx: CmsContext) =>
      getStore().documents,
  },

  listPublicDocs: {
    method: 'GET',
    description: 'Published documents (admins see everything).',
    input: noInput,
    run: async (_input: z.infer<typeof noInput>, ctx: CmsContext) => {
      const session = await resolveSession(ctx.request)
      if (session.isAdmin) return getStore().documents
      const all = getStore().documents
      const filtered: Record<string, Record<string, Doc>> = {}
      for (const [col, docs] of Object.entries(all)) {
        filtered[col] = {}
        for (const [id, doc] of Object.entries(docs)) {
          if (doc.published) filtered[col][id] = doc
        }
      }
      return filtered
    },
  },

  getDocEditorMeta: {
    method: 'GET',
    description: 'Revisions and translations for the document editor.',
    input: docRef,
    run: async (input: z.infer<typeof docRef>, _ctx: CmsContext) => ({
      revisions: listRevisions(input.collection, input.id),
      translations: listTranslations(input.collection, input.id),
    }),
  },

  restoreDocRevision: {
    method: 'POST',
    description: 'Restore a document revision (admin).',
    input: restoreDocRevisionInput,
    run: async (
      input: z.infer<typeof restoreDocRevisionInput>,
      ctx: CmsContext,
    ) => {
      await requireAdmin(ctx.request)
      const doc = restoreRevision(
        input.collection,
        input.id,
        input.revisionId,
        {
          actor: 'human',
          stage: false,
        },
      )
      return { ok: true, doc }
    },
  },

  saveDoc: {
    method: 'POST',
    description: 'Save a document directly (admin; human inline edit).',
    input: saveDocInput,
    run: async (input: z.infer<typeof saveDocInput>, ctx: CmsContext) => {
      await requireAdmin(ctx.request)
      // Human-driven inline save commits directly — the review queue is for
      // agent-proposed writes, not a person editing a document in front of them.
      commitDocument(input.collection, input.id, input.doc)
      return { ok: true }
    },
  },

  createDoc: {
    method: 'POST',
    description: 'Create a document (admin).',
    input: createDocInput,
    run: async (input: z.infer<typeof createDocInput>, ctx: CmsContext) => {
      await requireAdmin(ctx.request)
      const collection = getCmsConfig().collections[input.collection]
      if (!collection)
        throw new Error(`Unknown collection: ${input.collection}`)
      const existing = readDocument(input.collection, input.id)
      if (existing) {
        throw new Error(
          `Document "${input.id}" already exists in ${input.collection}.`,
        )
      }
      const initial = {
        ...emptyDoc(collection),
        ...(input.doc ?? {}),
      }
      const committed = commitDocument(input.collection, input.id, initial, {
        actor: 'human',
        summary: 'Created document',
      })
      return { ok: true, doc: committed }
    },
  },

  deleteDoc: {
    method: 'POST',
    description: 'Delete a document (admin).',
    input: docRef,
    run: async (input: z.infer<typeof docRef>, ctx: CmsContext) => {
      await requireAdmin(ctx.request)
      deleteDocument(input.collection, input.id, {
        actor: 'human',
        stage: false,
      })
      return { ok: true }
    },
  },

  proposeEdit: {
    method: 'POST',
    description: 'Propose an AI field edit (admin; returns, does not save).',
    input: proposeEditInput,
    run: async (input: z.infer<typeof proposeEditInput>, ctx: CmsContext) => {
      await requireAdmin(ctx.request)
      const collection = getCmsConfig().collections[input.collection]
      if (!collection)
        throw new Error(`Unknown collection: ${input.collection}`)
      const adapter = textAdapter('claude-sonnet-4-6')
      if (!adapter) {
        throw new Error(
          'Editing agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
        )
      }
      const current = (schemaFor(collection).safeParse(input.current).data ??
        emptyDoc(collection)) as Doc

      // Only the scalar fields go through structured output; a page's blocks are
      // edited by the on-page agent. (Also: a blocks schema emits oneOf, which
      // Anthropic structured output rejects.) Merge so blocks are preserved.
      const proposed = await chat({
        adapter,
        outputSchema: scalarSchemaFor(collection),
        systemPrompts: [
          `You edit the fields of a "${collection.label}" document in a CMS. ` +
            `Return the COMPLETE set of fields, not just the changed ones. Keep ` +
            `fields the instruction does not mention unchanged. Preserve existing ` +
            `voice unless asked to change it. Slugs are URL-safe, lowercase, hyphenated.`,
        ],
        messages: [
          {
            role: 'user',
            content:
              `Current document:\n${JSON.stringify(current, null, 2)}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })
      return { ...current, ...proposed } as Doc
    },
  },

  reviewSnapshot: {
    method: 'GET',
    description: 'Review queue: pending writes and audit trail.',
    input: noInput,
    run: async (_input: z.infer<typeof noInput>, _ctx: CmsContext) => ({
      pending: listPending(),
      audit: listAudit(),
    }),
  },

  approveChange: {
    method: 'POST',
    description: 'Approve a staged write (admin).',
    input: approveChangeInput,
    run: async (input: z.infer<typeof approveChangeInput>, ctx: CmsContext) => {
      await requireAdmin(ctx.request)
      return approve(input.id, { publish: input.publish })
    },
  },

  rejectChange: {
    method: 'POST',
    description: 'Reject a staged write (admin).',
    input: rejectChangeInput,
    run: async (input: z.infer<typeof rejectChangeInput>, ctx: CmsContext) => {
      await requireAdmin(ctx.request)
      return reject(input.id)
    },
  },

  agentChat: {
    method: 'POST',
    description: 'Conversational content agent (admin).',
    input: agentChatInput,
    run: async (input: z.infer<typeof agentChatInput>, ctx: CmsContext) => {
      await requireAdmin(ctx.request)
      const adapter = textAdapter('claude-sonnet-4-6')
      if (!adapter) {
        throw new Error(
          'Content agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
        )
      }
      const reply = await chat({
        adapter,
        tools: cmsTools('content-agent'),
        systemPrompts: [contentAgentSystem()],
        agentLoopStrategy: maxIterations(10),
        messages: input.messages,
        stream: false,
      })
      return { reply }
    },
  },

  editPageBlocks: {
    method: 'POST',
    description: 'Propose new blocks for a page via AI (admin).',
    input: editPageBlocksInput,
    run: async (
      input: z.infer<typeof editPageBlocksInput>,
      ctx: CmsContext,
    ) => {
      await requireAdmin(ctx.request)
      const adapter = textAdapter('claude-sonnet-4-6')
      if (!adapter) {
        throw new Error(
          'On-page agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
        )
      }
      const colName = input.collection ?? 'page'
      const blocksFieldName = resolveBlocksField(colName, input.blocksField)
      const doc = readDocument(colName, input.id)
      if (!doc) throw new Error(`No ${colName} with id "${input.id}".`)
      const rawBlocks = doc[blocksFieldName]
      const current = Array.isArray(rawBlocks) ? rawBlocks : []

      const result = await chat({
        adapter,
        outputSchema: z.object({ blocks: aiBlocksSchema() }),
        systemPrompts: [onPageSystem()],
        messages: [
          {
            role: 'user',
            content:
              `Current blocks:\n${JSON.stringify(current, null, 2)}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })
      return { blocks: normalizeBlocks(result.blocks) }
    },
  },

  editBlockWithAi: {
    method: 'POST',
    description: 'Edit a single block with AI (admin).',
    input: editBlockWithAiInput,
    run: async (
      input: z.infer<typeof editBlockWithAiInput>,
      ctx: CmsContext,
    ) => {
      await requireAdmin(ctx.request)
      const adapter = textAdapter('claude-sonnet-4-6')
      if (!adapter) {
        throw new Error(
          'On-page agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
        )
      }
      const typeName = String(input.block._type ?? '')
      const bt = blockTypeMap()[typeName]
      if (!bt) throw new Error(`Unknown block type: "${typeName}".`)

      const shape: Record<string, z.ZodTypeAny> = {}
      for (const f of bt.fields) {
        if (f.type === 'number') shape[f.name] = z.number().describe(f.label)
        else if (f.type === 'boolean')
          shape[f.name] = z.boolean().describe(f.label)
        else if (f.type === 'multiselect' || (f.type === 'relation' && f.many))
          shape[f.name] = z.array(z.string()).describe(f.label)
        else shape[f.name] = z.string().describe(f.label)
      }

      const result = await chat({
        adapter,
        outputSchema: z.object(shape),
        systemPrompts: [
          `You edit a single "${bt.label}" (${bt.type}) block on a CMS page` +
            (input.pageTitle ? ` titled "${input.pageTitle}"` : '') +
            `. Given the current block fields and the user's instruction, return the complete updated fields for this block. ` +
            `Keep fields not mentioned by the instruction unchanged. ` +
            `Write real, specific copy (use Markdown for markdown fields). ` +
            `Leave image URLs unchanged unless explicitly given a URL.`,
        ],
        messages: [
          {
            role: 'user',
            content:
              `Current "${bt.label}" block:\n${JSON.stringify(input.block, null, 2)}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })

      const nextBlock: Block = { _type: bt.type }
      for (const f of bt.fields) {
        nextBlock[f.name] = (result[f.name] ??
          input.block[f.name] ??
          '') as Block[string]
      }
      return { block: nextBlock }
    },
  },

  editFieldWithAi: {
    method: 'POST',
    description: 'Edit a single field with AI (admin).',
    input: editFieldWithAiInput,
    run: async (
      input: z.infer<typeof editFieldWithAiInput>,
      ctx: CmsContext,
    ) => {
      await requireAdmin(ctx.request)
      const adapter = textAdapter('claude-sonnet-4-6')
      if (!adapter) {
        throw new Error(
          'On-page agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
        )
      }
      const isMarkdown =
        input.fieldType === 'markdown' ||
        input.fieldType === 'textarea' ||
        input.fieldName === 'markdown' ||
        input.fieldName === 'body'

      const result = await chat({
        adapter,
        outputSchema: z.object({
          value: z
            .string()
            .describe(
              `Updated value for ${input.fieldLabel} (${input.fieldName})`,
            ),
        }),
        systemPrompts: [
          `You edit a single field ("${input.fieldLabel}") on a CMS page` +
            (input.contextTitle ? ` titled "${input.contextTitle}"` : '') +
            `. ` +
            (isMarkdown
              ? `This field supports full GitHub-Flavored Markdown. Preserve existing structure and voice where appropriate, and return only the updated markdown content in the "value" field.`
              : `This is a plain-text field (such as a title, heading, caption, or label). Do not wrap it in quotes or markdown headings—return only the clean updated text string in the "value" field.`),
        ],
        messages: [
          {
            role: 'user',
            content:
              `Current ${input.fieldLabel} (${input.fieldName}):\n${input.currentValue || '(empty)'}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })
      return { value: result.value }
    },
  },

  savePageBlocks: {
    method: 'POST',
    description: 'Save human-approved edited blocks for a page (admin).',
    input: savePageBlocksInput,
    run: async (
      input: z.infer<typeof savePageBlocksInput>,
      ctx: CmsContext,
    ) => {
      await requireAdmin(ctx.request)
      const colName = input.collection ?? 'page'
      const blocksFieldName = resolveBlocksField(colName, input.blocksField)
      const doc = readDocument(colName, input.id)
      if (!doc) throw new Error(`No ${colName} with id "${input.id}".`)
      commitDocument(colName, input.id, {
        ...doc,
        [blocksFieldName]: input.blocks,
      })
      return { ok: true }
    },
  },
  // oxlint-disable-next-line no-explicit-any -- registry is intentionally heterogenous; per-op types are preserved via typeof ops
} satisfies Record<string, CmsOperation<any, any>>

export const ops = _ops

export type CmsOpName = keyof typeof ops

export type OpInput<N extends CmsOpName> = z.input<(typeof ops)[N]['input']>

export type OpOutput<N extends CmsOpName> = Awaited<
  ReturnType<(typeof ops)[N]['run']>
>

// --- Agent system prompts (built lazily; they read the app's config) --------

function fieldDescriptionSuffix(field: { description?: string }): string {
  return field.description ? ` (${field.description})` : ''
}

function collectionsBrief(): string {
  return Object.values(getCmsConfig().collections)
    .map(
      (c) =>
        `- ${c.name} ("${c.label}"): fields ${c.fields
          .map(
            (f) =>
              `${f.name}:${f.type}${fieldDescriptionSuffix(f as { description?: string })}`,
          )
          .join(', ')}`,
    )
    .join('\n')
}

function blocksBrief(): string {
  return blockTypes()
    .map(
      (b) =>
        `  - { "_type": "${b.type}", ${b.fields
          .map(
            (f) =>
              `"${f.name}": <${f.type}${fieldDescriptionSuffix(f as { description?: string })}>`,
          )
          .join(', ')} }`,
    )
    .join('\n')
}

const contentAgentSystem = () =>
  `You are the content agent for a CMS. You help create and edit content by ` +
  `calling tools. Collections and their fields:\n` +
  `${collectionsBrief()}\n\n` +
  `A page's "blocks" field is an ordered array of typed blocks. Available blocks:\n` +
  `${blocksBrief()}\n\n` +
  `Rules:\n` +
  `- To create content, call create_document with a url-safe id and every field.\n` +
  `- To edit, call read_document first, then update_document with the COMPLETE updated document.\n` +
  `- For a page, compose "blocks" as an array, e.g. a hero then a few richText blocks. ` +
  `Use markdown in richText. Start most pages with a hero.\n` +
  `- Every write you make is STAGED for human approval in the review queue; it is ` +
  `not published until a person approves it. Tell the user what you staged and that ` +
  `it is awaiting approval.\n` +
  `- Image fields hold URL paths; leave them empty ("") unless given a URL. ` +
  `Never invent image URLs — a human adds images in the editor.\n` +
  `- Write real, specific copy — never lorem ipsum or placeholders.\n` +
  `- Be concise. After acting, summarize what you staged in one or two sentences.`

const onPageSystem = () =>
  `You edit the blocks of a CMS page in place. Given the current blocks and an ` +
  `instruction, return the COMPLETE updated blocks array. Keep blocks the ` +
  `instruction doesn't touch unchanged, preserve their order unless asked, and ` +
  `write real copy. Available block types:\n` +
  `${blocksBrief()}\n` +
  `Image fields are URLs — leave them as given, don't invent them.`

function resolveBlocksField(
  collectionName: string,
  explicitField?: string,
): string {
  if (explicitField) return explicitField
  const col = getCmsConfig().collections[collectionName]
  const found = col?.fields.find((f) => f.type === 'blocks')
  return found?.name ?? 'blocks'
}
