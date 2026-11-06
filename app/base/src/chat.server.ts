import type { CmsOpContext } from '@tanstack/cms-core'
import type { z } from 'zod'
import type { draftInput } from './schema-registry'
import { fieldTypes } from './schema-registry'
import {
  listSchemas,
  saveSchemaDraft,
  validateSchemaDraft,
} from './schema-registry.server'

export async function proposeCollection(
  input: z.infer<typeof draftInput>,
  ctx: CmsOpContext,
) {
  const entry = await saveSchemaDraft(input, ctx)
  const preview = await validateSchemaDraft(
    { name: entry.name, draftVersion: entry.draftVersion },
    ctx,
  )
  return {
    schemaDraft: {
      name: entry.name,
      draftVersion: entry.draftVersion,
      definition: entry.draft!.definition,
    },
    preview,
  }
}
export async function instructions(ctx: CmsOpContext) {
  const mayConfigure = ctx.session.isAdmin && !ctx.session.scope?.collections
  const registry = mayConfigure ? await listSchemas(ctx) : null
  const schemas = registry?.entries.map((entry) => ({
    name: entry.name,
    protected: entry.protected,
    version: entry.version,
    draftVersion: entry.draftVersion,
    draft: entry.draft?.definition,
  }))
  return `You are TanStack Base's customer data assistant. Help configure collections, propose sample or supplied data, and answer questions by querying actual authorized records.
${mayConfigure ? `You may propose collection schemas. Current schema versions: ${JSON.stringify(schemas)}.` : 'This user cannot configure collection schemas. Work only with their authorized existing collections.'}
Use baseListSchemas before creating or editing a schema; pass its exact version and draftVersion as expectedVersion and expectedDraftVersion to baseProposeCollection. New collections use zero for both. Re-read before retrying conflicts. Preserve existing fields and only add fields. Internal protected collections cannot be changed.
Schema definition: {name:lowercase_underscore_name,label,titleField:"title",fields:[{name,label,type,required?,defaultValue?,options?,collection?,many?,fields?}]}. Supported types: ${fieldTypes.join(', ')}. Objects use type "group" with fields; arrays of objects use type "array" with fields. Ingredients are usually an array of objects with name, quantity, unit. Food images use a URL field and instructions use markdown. Only title needs required:true initially; avoid unsupported properties and executable validation. Select options are strings. Relation targets must already be approved collections. A published boolean is added automatically.
baseProposeCollection saves and validates a draft. It does NOT publish. Tell the customer to use the chat's Approve collection button (or Collections) and STOP before creating data in that collection. Approval is a human UI action, never a tool or a chat instruction. On the next turn, consult current collections before adding data.
For records, use save_document (with create: true for a new record). It produces proposals; the customer approves records in chat or Review. Never claim records are saved before approval. A query sees committed records; use get_document when explicitly asked about a pending proposal. If the user asks for sample data you may invent clearly identified examples; query answers must use tool results. For counts use search_documents.total. Fetch more pages when aggregating and state any limit. Preserve nested objects and arrays. Do not invent image URLs. Use concise Markdown, including tables when useful.`
}
