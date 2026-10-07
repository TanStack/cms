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
      'List documents. Optionally filter by collection and/or locale. Each result has id, collection, title, published, pending, revision, locale, and publishAt schedule metadata.',
    inputSchema: z.object({
      collection: z
        .string()
        .optional()
        .describe('Collection name to filter by, e.g. "page" or "post".'),
      locale: z
        .string()
        .optional()
        .describe(
          'Optional BCP-47 locale code to filter by, e.g. "en" or "es".',
        ),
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
  {
    name: 'list_revisions',
    description:
      'List the historical revision tree for a document, ordered newest revision first.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
    }),
  },
  {
    name: 'restore_revision',
    description:
      'Propose restoring a previous revision of a document by revision ID or revision number (e.g. "1"). Staged for human approval in the review queue.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      revision: z
        .string()
        .describe('Revision ID or revision number (e.g. "1" or "v1").'),
    }),
  },
  {
    name: 'schedule_document',
    description:
      'Propose scheduling a document to publish at an ISO 8601 timestamp (publishAt), or clear an existing schedule by passing an empty string. Staged for human approval.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      publishAt: z
        .string()
        .describe(
          'ISO 8601 datetime string (e.g. "2026-12-01T09:00:00Z") or "" to clear schedule.',
        ),
    }),
  },
  {
    name: 'list_translations',
    description:
      'List all locale variants (canonical document and linked translations) for a document.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
    }),
  },
  {
    name: 'delete_document',
    description:
      'Propose deleting an existing document by collection and id. Staged for human approval in the review queue.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      instruction: z
        .string()
        .optional()
        .describe('Short note on why this document is being deleted.'),
    }),
  },
  {
    name: 'unpublish_document',
    description:
      'Propose unpublishing a published document (reverting it to draft status). Staged for human approval.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      instruction: z
        .string()
        .optional()
        .describe('Short note on why this document is being unpublished.'),
    }),
  },
  {
    name: 'search_documents',
    description:
      'Search and filter documents across one or all collections by text query, locale, and published status.',
    inputSchema: z.object({
      collection: z.string().optional(),
      query: z
        .string()
        .optional()
        .describe(
          'Case-insensitive search query matching title, id, or content.',
        ),
      locale: z.string().optional(),
      publishedOnly: z.boolean().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    }),
  },
]
