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
import { collections, emptyDoc, schemaFor } from '@/collections'
import * as store from './store'
import { cmsTools } from './cms-tools'
import type { AnyTextAdapter } from '@tanstack/ai'
import type { Doc } from '@/collections'

// --- Inline editor ---------------------------------------------------------

export const listDocs = createServerFn({ method: 'GET' }).handler(
  () => store.getStore().documents,
)

const docRef = z.object({ collection: z.string(), id: z.string() })

export const saveDoc = createServerFn({ method: 'POST' })
  .inputValidator(docRef.extend({ doc: z.record(z.string(), z.unknown()) }))
  .handler(({ data }) => {
    // Human-driven inline save commits directly — the review queue is for
    // agent-proposed writes, not a person editing a document in front of them.
    store.commitDocument(data.collection, data.id, data.doc)
    return { ok: true }
  })

function textAdapter(model: 'claude-sonnet-4-6'): AnyTextAdapter | null {
  if (!process.env.ANTHROPIC_API_KEY) return null
  return anthropicText(model) as unknown as AnyTextAdapter
}

export const proposeEdit = createServerFn({ method: 'POST' })
  .inputValidator(
    docRef.extend({
      instruction: z.string().min(1),
      current: z.record(z.string(), z.unknown()),
    }),
  )
  .handler(async ({ data }) => {
    const collection = collections[data.collection]
    if (!collection) throw new Error(`Unknown collection: ${data.collection}`)
    const adapter = textAdapter('claude-sonnet-4-6')
    if (!adapter) {
      throw new Error(
        'Editing agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
      )
    }
    const current = (schemaFor(collection).safeParse(data.current).data ??
      emptyDoc(collection)) as Doc

    const proposed = await chat({
      adapter,
      outputSchema: schemaFor(collection),
      systemPrompts: [
        `You edit documents in a "${collection.label}" collection of a CMS. ` +
          `Return the COMPLETE updated document with every field, not just the ` +
          `changed ones. Keep fields the instruction does not mention unchanged. ` +
          `Preserve existing voice unless asked to change it. Slugs are ` +
          `URL-safe, lowercase, hyphenated.`,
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
    return proposed as Doc
  })

// --- Review queue ----------------------------------------------------------

export const reviewSnapshot = createServerFn({ method: 'GET' }).handler(() => ({
  pending: store.listPending(),
  audit: store.listAudit(),
}))

const idInput = z.object({ id: z.string() })

export const approveChange = createServerFn({ method: 'POST' })
  .inputValidator(idInput)
  .handler(({ data }) => store.approve(data.id))

export const rejectChange = createServerFn({ method: 'POST' })
  .inputValidator(idInput)
  .handler(({ data }) => store.reject(data.id))

// --- Conversational content agent ------------------------------------------

function collectionsBrief(): string {
  return Object.values(collections)
    .map(
      (c) =>
        `- ${c.name} ("${c.label}"): fields ${c.fields
          .map((f) => `${f.name}:${f.type}`)
          .join(', ')}`,
    )
    .join('\n')
}

const CONTENT_AGENT_SYSTEM =
  `You are the content agent for a CMS. You help create and edit content by ` +
  `calling tools. Collections and their fields:\n` +
  `${collectionsBrief()}\n\n` +
  `Rules:\n` +
  `- To create content, call create_document with a url-safe id and every field.\n` +
  `- To edit, call read_document first, then update_document with the COMPLETE updated document.\n` +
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
    const adapter = textAdapter('claude-sonnet-4-6')
    if (!adapter) {
      throw new Error(
        'Content agent needs a real LLM. Set ANTHROPIC_API_KEY and restart (see README).',
      )
    }
    const reply = await chat({
      adapter,
      tools: cmsTools('content-agent'),
      systemPrompts: [CONTENT_AGENT_SYSTEM],
      agentLoopStrategy: maxIterations(10),
      messages: data.messages,
      stream: false,
    })
    return { reply }
  })
