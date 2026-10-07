/**
 * TanStack Start server functions for the CMS UI:
 *   - inline single-document editor (listDocs, saveDoc, proposeEdit)
 *   - the review queue (reviewSnapshot, approveChange, rejectChange)
 *   - the conversational content agent (agentChat)
 *
 * Server-only.
 */
import { createServerFn } from '@tanstack/react-start'
import { chat, maxIterations } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { z } from 'zod'
import {
  aiBlocksSchema,
  blockTypeMap,
  blockTypes,
  emptyDoc,
  normalizeBlocks,
  scalarSchemaFor,
  schemaFor,
} from '../schema'
import { getCmsConfig } from '../config'
import * as store from './store'
import { cmsTools } from './cms-tools'
import { requireAdmin, resolveSession } from './auth'
import { hasImageAi } from './images'
import type { AnyTextAdapter } from '@tanstack/ai'
import type { Block, Doc } from '../schema'

// --- Auth session & AI capabilities ----------------------------------------

export function textAdapter(
  model: 'claude-sonnet-4-6',
): AnyTextAdapter | null {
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

export const getAuthSession = createServerFn({ method: 'GET' }).handler(
  async () => resolveAuthSession(),
)

// --- Inline editor ---------------------------------------------------------

export const listDocs = createServerFn({ method: 'GET' }).handler(
  () => store.getStore().documents,
)

export const listPublicDocs = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await resolveSession()
    if (session.isAdmin) return store.getStore().documents
    const all = store.getStore().documents
    const filtered: Record<string, Record<string, Doc>> = {}
    for (const [col, docs] of Object.entries(all)) {
      filtered[col] = {}
      for (const [id, doc] of Object.entries(docs)) {
        if (doc.published) filtered[col][id] = doc
      }
    }
    return filtered
  },
)

const docRef = z.object({ collection: z.string(), id: z.string() })

export const getDocEditorMeta = createServerFn({ method: 'GET' })
  .inputValidator(docRef)
  .handler(({ data }) => ({
    revisions: store.listRevisions(data.collection, data.id),
    translations: store.listTranslations(data.collection, data.id),
  }))

export const restoreDocRevision = createServerFn({ method: 'POST' })
  .inputValidator(docRef.extend({ revisionId: z.string() }))
  .handler(async ({ data }) => {
    await requireAdmin()
    const doc = store.restoreRevision(
      data.collection,
      data.id,
      data.revisionId,
      { actor: 'human', stage: false },
    )
    return { ok: true, doc }
  })

export const saveDoc = createServerFn({ method: 'POST' })
  .inputValidator(docRef.extend({ doc: z.record(z.string(), z.unknown()) }))
  .handler(async ({ data }) => {
    await requireAdmin()
    // Human-driven inline save commits directly — the review queue is for
    // agent-proposed writes, not a person editing a document in front of them.
    store.commitDocument(data.collection, data.id, data.doc)
    return { ok: true }
  })

export const createDoc = createServerFn({ method: 'POST' })
  .inputValidator(
    docRef.extend({
      doc: z.record(z.string(), z.unknown()).optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    const collection = getCmsConfig().collections[data.collection]
    if (!collection) throw new Error(`Unknown collection: ${data.collection}`)
    const existing = store.readDocument(data.collection, data.id)
    if (existing) {
      throw new Error(
        `Document "${data.id}" already exists in ${data.collection}.`,
      )
    }
    const initial = {
      ...emptyDoc(collection),
      ...(data.doc ?? {}),
    }
    const committed = store.commitDocument(data.collection, data.id, initial, {
      actor: 'human',
      summary: 'Created document',
    })
    return { ok: true, doc: committed }
  })

export const deleteDoc = createServerFn({ method: 'POST' })
  .inputValidator(docRef)
  .handler(async ({ data }) => {
    await requireAdmin()
    const s = store as {
      deleteDocument?: (
        col: string,
        id: string,
        opts: { actor: 'human'; stage: boolean },
      ) => unknown
    }
    if (typeof s.deleteDocument === 'function') {
      s.deleteDocument(data.collection, data.id, {
        actor: 'human',
        stage: false,
      })
    }
    return { ok: true }
  })

export const proposeEdit = createServerFn({ method: 'POST' })
  .inputValidator(
    docRef.extend({
      instruction: z.string().min(1),
      current: z.record(z.string(), z.unknown()),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    const collection = getCmsConfig().collections[data.collection]
    if (!collection) throw new Error(`Unknown collection: ${data.collection}`)
    const adapter = textAdapter('claude-sonnet-4-6')
    if (!adapter) {
      throw new Error(
        'Editing agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
      )
    }
    const current = (schemaFor(collection).safeParse(data.current).data ??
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
            `Instruction:\n${data.instruction}`,
        },
      ],
    })
    return { ...current, ...proposed } as Doc
  })

// --- Review queue ----------------------------------------------------------

export const reviewSnapshot = createServerFn({ method: 'GET' }).handler(() => ({
  pending: store.listPending(),
  audit: store.listAudit(),
}))

const idInput = z.object({ id: z.string(), publish: z.boolean().optional() })

export const approveChange = createServerFn({ method: 'POST' })
  .inputValidator(idInput)
  .handler(async ({ data }) => {
    await requireAdmin()
    return store.approve(data.id, { publish: data.publish })
  })

export const rejectChange = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    await requireAdmin()
    return store.reject(data.id)
  })

// --- Conversational content agent ------------------------------------------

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

// Built lazily (not at module load) because it reads the app's config, which is
// registered by `defineCms` at startup.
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

const agentMessage = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
})

export const agentChat = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ messages: z.array(agentMessage).min(1) }))
  .handler(async ({ data }) => {
    await requireAdmin()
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
      messages: data.messages,
      stream: false,
    })
    return { reply }
  })

// --- On-page agent (live block & field editing) ----------------------------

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

/** Propose a new blocks array for a page. Returns blocks; the page previews them. */
export const editPageBlocks = createServerFn({ method: 'POST' })
  .inputValidator(
    z.object({
      id: z.string(),
      collection: z.string().optional(),
      blocksField: z.string().optional(),
      instruction: z.string().min(1),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    const adapter = textAdapter('claude-sonnet-4-6')
    if (!adapter) {
      throw new Error(
        'On-page agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
      )
    }
    const colName = data.collection ?? 'page'
    const blocksFieldName = resolveBlocksField(colName, data.blocksField)
    const doc = store.readDocument(colName, data.id)
    if (!doc) throw new Error(`No ${colName} with id "${data.id}".`)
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
            `Instruction:\n${data.instruction}`,
        },
      ],
    })
    return { blocks: normalizeBlocks(result.blocks) }
  })

/** Edit a single selected block with AI. */
export const editBlockWithAi = createServerFn({ method: 'POST' })
  .inputValidator(
    z.object({
      block: z.record(z.string(), z.unknown()),
      instruction: z.string().min(1),
      pageTitle: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    const adapter = textAdapter('claude-sonnet-4-6')
    if (!adapter) {
      throw new Error(
        'On-page agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
      )
    }
    const typeName = String(data.block._type ?? '')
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
          (data.pageTitle ? ` titled "${data.pageTitle}"` : '') +
          `. Given the current block fields and the user's instruction, return the complete updated fields for this block. ` +
          `Keep fields not mentioned by the instruction unchanged. ` +
          `Write real, specific copy (use Markdown for markdown fields). ` +
          `Leave image URLs unchanged unless explicitly given a URL.`,
      ],
      messages: [
        {
          role: 'user',
          content:
            `Current "${bt.label}" block:\n${JSON.stringify(data.block, null, 2)}\n\n` +
            `Instruction:\n${data.instruction}`,
        },
      ],
    })

    const nextBlock: Block = { _type: bt.type }
    for (const f of bt.fields) {
      nextBlock[f.name] = (result[f.name] ??
        data.block[f.name] ??
        '') as Block[string]
    }
    return { block: nextBlock }
  })

/** Edit a single field (title, heading, excerpt, markdown body, etc.) with AI. */
export const editFieldWithAi = createServerFn({ method: 'POST' })
  .inputValidator(
    z.object({
      fieldName: z.string(),
      fieldLabel: z.string(),
      fieldType: z.enum(['text', 'textarea', 'markdown']),
      currentValue: z.string(),
      instruction: z.string().min(1),
      contextTitle: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    const adapter = textAdapter('claude-sonnet-4-6')
    if (!adapter) {
      throw new Error(
        'On-page agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
      )
    }
    const isMarkdown =
      data.fieldType === 'markdown' ||
      data.fieldType === 'textarea' ||
      data.fieldName === 'markdown' ||
      data.fieldName === 'body'

    const result = await chat({
      adapter,
      outputSchema: z.object({
        value: z
          .string()
          .describe(`Updated value for ${data.fieldLabel} (${data.fieldName})`),
      }),
      systemPrompts: [
        `You edit a single field ("${data.fieldLabel}") on a CMS page` +
          (data.contextTitle ? ` titled "${data.contextTitle}"` : '') +
          `. ` +
          (isMarkdown
            ? `This field supports full GitHub-Flavored Markdown. Preserve existing structure and voice where appropriate, and return only the updated markdown content in the "value" field.`
            : `This is a plain-text field (such as a title, heading, caption, or label). Do not wrap it in quotes or markdown headings—return only the clean updated text string in the "value" field.`),
      ],
      messages: [
        {
          role: 'user',
          content:
            `Current ${data.fieldLabel} (${data.fieldName}):\n${data.currentValue || '(empty)'}\n\n` +
            `Instruction:\n${data.instruction}`,
        },
      ],
    })
    return { value: result.value }
  })

/** Save edited blocks for a page (human approved the on-page change). */
export const savePageBlocks = createServerFn({ method: 'POST' })
  .inputValidator(
    z.object({
      id: z.string(),
      collection: z.string().optional(),
      blocksField: z.string().optional(),
      blocks: z.array(z.record(z.string(), z.unknown())),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    const colName = data.collection ?? 'page'
    const blocksFieldName = resolveBlocksField(colName, data.blocksField)
    const doc = store.readDocument(colName, data.id)
    if (!doc) throw new Error(`No ${colName} with id "${data.id}".`)
    store.commitDocument(colName, data.id, {
      ...doc,
      [blocksFieldName]: data.blocks,
    })
    return { ok: true }
  })
