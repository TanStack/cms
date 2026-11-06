/**
 * Result schemas for the built-in operations, used only to describe them in
 * the OpenAPI document.
 */
import { z } from 'zod'

const doc = z
  .record(z.string(), z.unknown())
  .describe(
    "The document's fields plus system metadata (`published`, `_revision`, …).",
  )

const docEntry = z.object({ collection: z.string(), id: z.string(), doc })

const docSummary = z.object({
  id: z.string(),
  collection: z.string(),
  title: z.string(),
  published: z.boolean(),
  pending: z.boolean(),
  publishAt: z.string().optional(),
  scheduled: z.boolean().optional(),
  locale: z.string().optional(),
  translationOf: z.string().optional(),
  revision: z.number().optional(),
  updatedAt: z.string().optional(),
  deletedAt: z.string().optional(),
  values: z.record(z.string(), z.unknown()).optional(),
})

const mediaItem = z.object({
  id: z.string(),
  key: z.string(),
  filename: z.string(),
  ext: z.string(),
  mime: z.string(),
  sizeBytes: z.number(),
  kind: z.enum(['image', 'video', 'audio', 'doc']).optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  alt: z.string().optional(),
  caption: z.string().optional(),
  credit: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  createdAt: z.string(),
  url: z.string(),
})

export const okOutput = z.object({ ok: z.boolean() })

export const redirectOutput = z
  .object({ to: z.string(), status: z.union([z.literal(301), z.literal(302)]) })
  .nullable()

export const publicDocumentOutput = docEntry.nullable()

const readResult = docEntry.extend({
  locator: z
    .string()
    .nullable()
    .describe('The document’s locator (`get` finds it by): its slug, or id.'),
  relations: z
    .record(z.string(), z.union([doc, z.array(doc), z.null()]))
    .optional()
    .describe(
      'Related documents by relation field path, unless `populate: false`.',
    ),
})

export const getOutput = readResult.nullable()

export const listOutput = z.object({
  items: z.array(readResult),
  total: z.number(),
  nextCursor: z.string().optional(),
})

export const publishedDocumentsOutput = z.object({
  items: z.array(z.object({ id: z.string(), doc })),
  total: z.number(),
  nextCursor: z.string().optional(),
})

export const documentSummariesOutput = z.object({
  items: z.array(docSummary),
  total: z.number(),
})

export const documentOutput = z.object({
  doc: doc.nullable(),
  isPending: z.boolean(),
  pendingId: z.string().optional(),
  pendingSource: z.string().optional(),
  pendingVersion: z.number().optional(),
  livePublished: z.boolean(),
})

export const writeOutput = z.object({
  ok: z.literal(true),
  staged: z
    .boolean()
    .describe(
      'True when the change went to the review queue; false when it is live (including an auto-approved save) or saved as a draft.',
    ),
  draft: z
    .boolean()
    .optional()
    .describe('True when saved as a draft of a published document.'),
  pendingId: z.string().optional(),
  doc,
})

const writeState = z.object({
  label: z.string().describe("The workflow's label for the state."),
  published: z.boolean(),
  revision: z
    .number()
    .describe(
      'The live `_revision` (0 for none): the next `expectedRevision`.',
    ),
  changeSet: z
    .object({
      id: z.string(),
      version: z.number().describe('The next save’s `expectedPendingVersion`.'),
      source: z.enum(['agent', 'review', 'draft']),
      publishAt: z.string().nullable(),
    })
    .nullable(),
})

const actionDescriptor = z.object({
  type: z.string(),
  label: z.string(),
  tone: z.enum(['default', 'primary', 'danger']).optional(),
})

export const writeResultOutput = docEntry.extend({
  state: writeState,
  availableActions: z.array(actionDescriptor),
})

export const actResultOutput = writeResultOutput.extend({
  doc: doc.nullable(),
})

export const mediaListOutput = z.object({
  items: z.array(mediaItem),
  total: z.number(),
})

export const mediaItemOutput = mediaItem

export const maybeMediaItemOutput = mediaItem.nullable()

export const uploadOutput = z.object({ url: z.string(), item: mediaItem })
