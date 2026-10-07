/**
 * The CMS operation registry — names, descriptions, and input schemas only.
 *
 * This file is client-safe (no server imports), so it is the single source of
 * truth shared by every surface that exposes these operations:
 *   - the in-app content agent (wrapped as `@tanstack/ai` tools)
 *   - the HTTP MCP server (for Claude Desktop / external agents)
 *   - the in-page WebMCP tools (for a browser agent like Claude in Chrome)
 *   - the `/api/cms` RPC the WebMCP handlers call
 *
 * The server attaches handlers in `server/cms-ops.ts`; the browser attaches
 * fetch handlers in `lib/webmcp.tsx`. Both iterate this list, so a new
 * operation shows up everywhere at once. "Define the tool once, expose it to
 * every agent" — the concept doc's agent-native thesis.
 */
import { z } from 'zod'

export interface OpSchema {
  name: string
  description: string
  inputSchema: z.ZodTypeAny
}

const docFields = z.record(z.string(), z.unknown())

export const opSchemas: Array<OpSchema> = [
  {
    name: 'list_collections',
    description:
      'List the content collections (e.g. page, post) and the fields each one has.',
    inputSchema: z.object({}),
  },
  {
    name: 'list_documents',
    description:
      'List documents. Optionally filter to one collection. Each result has id, collection, title, published, and whether it is a pending (unapproved) draft.',
    inputSchema: z.object({
      collection: z
        .string()
        .optional()
        .describe('Collection name to filter by, e.g. "page" or "post".'),
    }),
  },
  {
    name: 'read_document',
    description: 'Read the full contents of one document by collection and id.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
    }),
  },
  {
    name: 'create_document',
    description:
      'Propose creating a new document. The write is STAGED for human approval and is not published until a person approves it in the review queue. Provide a url-safe id (lowercase, hyphenated) and every field for the collection.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string().describe('url-safe id, lowercase and hyphenated'),
      doc: docFields.describe('All fields for the new document.'),
      instruction: z
        .string()
        .optional()
        .describe(
          'Short note on what was requested, shown in the review queue.',
        ),
    }),
  },
  {
    name: 'update_document',
    description:
      'Propose updating an existing document. Read it first, then send the COMPLETE updated document (every field, not just the changed ones). The write is STAGED for human approval.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      doc: docFields.describe('The complete updated document.'),
      instruction: z
        .string()
        .optional()
        .describe(
          'Short note on what was requested, shown in the review queue.',
        ),
    }),
  },
]
