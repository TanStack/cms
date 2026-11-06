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
import { getCmsConfig } from './config'
import { CmsError } from './errors'
import type { ActionDescriptor } from './document-state'
import type { Permission } from './lib/access'
import type { AccessContext } from './lib/access-context'
import type { CmsSession } from './lib/auth'
import type {
  Doc,
  InferStandardInput,
  InferStandardOutput,
  JsonValue,
  StandardSchemaV1,
  StandardSchemaV1Issue,
} from './schema'
import type { PendingSource } from './storage/types'

export interface OpSchema {
  name: string
  description: string
  inputSchema: z.ZodTypeAny
  /** `write` ops stage changes in the review queue; `read` ops never mutate. */
  kind: 'read' | 'write'
}

/**
 * Who may call an operation: anyone (`public`), or sessions holding the
 * permission. Ops narrow further per collection inside `run`.
 */
export type OpAccess = 'public' | Permission

/** What an operation runs with. */
export interface CmsOpContext {
  /** The incoming request, when the transport has one. */
  request?: Request
  session: CmsSession
  /**
   * The caller's access context, built once per call by the transport (from
   * `resolveSession(request)`, or the host's own context). Read with it
   * (`cmsAs(cms, ctx.access)` or the store's `…As` verbs) instead of
   * re-checking `session` by hand.
   */
  access: AccessContext
  /**
   * Who is calling, recorded on staged writes: `human` (admin and Start
   * server functions), `api` (HTTP), or an agent surface (`content-agent`,
   * `mcp`, `webmcp`).
   */
  actor: string
}

/** Actual, authorized tool executions returned by a chat turn. */
export interface CmsToolResult {
  name: string
  kind: 'read' | 'write'
  status: 'success' | 'error'
  result: JsonValue
}

/**
 * A Standard Schema validator (https://standardschema.dev) usable as an op
 * `input`. Any Standard Schema library satisfies it — zod v4, valibot,
 * arktype, … — so ops are no longer tied to zod. An optional `toJsonSchema()`
 * lets a non-zod schema contribute to the OpenAPI/MCP surface (zod schemas are
 * detected and converted automatically); without it, that op's input schema is
 * omitted from the OpenAPI document (it still validates at runtime).
 */
export type OpInputSchema<
  TParsed = unknown,
  TInput = TParsed,
> = StandardSchemaV1<TInput, TParsed> & {
  toJsonSchema?: () => Record<string, unknown>
}

/**
 * One CMS operation. Every transport serves it: a TanStack Start server
 * function, `POST|GET /api/cms/v1/ops/:name`, and the OpenAPI document. Ops
 * with `agent` are also tools for the content agent, the MCP server, and
 * WebMCP.
 */
// oxlint-disable-next-line no-explicit-any -- the input type is inferred per op
export interface CmsOpDefinition<TInput = any, TOutput = unknown> {
  name: string
  /** GET ops also accept `?input=<json>`; every op accepts a POST body. Default `POST`. */
  method?: 'GET' | 'POST'
  access: OpAccess
  description: string
  /**
   * Any Standard Schema validator (zod stays the default). The parsed value is
   * what `run` receives. zod schemas also feed OpenAPI/MCP JSON Schema
   * generation; other validators may add a `toJsonSchema()` to do the same.
   */
  input: OpInputSchema<TInput>
  /** Describes the result in the OpenAPI document. Not checked at runtime. */
  output?: z.ZodType
  run: (input: TInput, ctx: CmsOpContext) => Promise<TOutput>
  /**
   * Expose the op as an agent tool. `write` tools should stage their changes
   * (see `stageWrite`) so they land in the review queue.
   */
  agent?: { kind: 'read' | 'write' }
}

/**
 * Type-safe identity helper for an app-defined operation (`defineCms({ ops })`).
 * `input` accepts any Standard Schema; the parsed-output type drives `run`'s
 * `input` parameter, so zod schemas infer exactly as before.
 */
export function defineOp<
  TSchema extends OpInputSchema,
  TOutput,
  const TName extends string = string,
  TParsed = InferStandardOutput<TSchema>,
>(op: {
  name: TName
  method?: 'GET' | 'POST'
  access: OpAccess
  description: string
  input: TSchema
  output?: z.ZodType
  run: (input: TParsed, ctx: CmsOpContext) => Promise<TOutput>
  agent?: { kind: 'read' | 'write' }
}): CmsOpDefinition<TParsed, TOutput> & { name: TName } {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(op.name)) {
    throw new Error(
      `defineOp: "${op.name}" must start with a letter and use only letters, digits, and _.`,
    )
  }
  // oxlint-disable-next-line eslint-js/no-restricted-syntax -- op is validated above; the double cast only re-narrows the generic `name` literal, which has no structural overlap TS can check.
  return op as unknown as CmsOpDefinition<TParsed, TOutput> & { name: TName }
}

/**
 * Validate `value` through any Standard Schema and return the parsed output,
 * throwing a `BAD_REQUEST` `CmsError` (with the schema's issues) on failure.
 * The single validation path for every op transport — behaviour for zod inputs
 * is identical to `schema.safeParse(value)` (same accept/reject, same parsed
 * output), and it works for any other Standard Schema validator too.
 */
export async function validateWithStandardSchema<TParsed>(
  schema: StandardSchemaV1<unknown, TParsed>,
  value: unknown,
): Promise<TParsed> {
  const result = await schema['~standard'].validate(value)
  if (result.issues) {
    throw new CmsError('Invalid input.', 'BAD_REQUEST', {
      issues: result.issues as ReadonlyArray<StandardSchemaV1Issue>,
    })
  }
  return result.value
}

/** Inferred pre-parse input type of an op's schema (replaces `z.input`). */
export type OpInputOf<Op extends { input: StandardSchemaV1 }> =
  InferStandardInput<Op['input']>

/** Inferred parsed (post-validate) type of an op's schema (replaces `z.output`). */
export type OpOutputOf<Op extends { input: StandardSchemaV1 }> =
  InferStandardOutput<Op['input']>

/** Operations registered by the app (`defineCms({ ops })`). */
export function configuredOps(): ReadonlyArray<CmsOpDefinition> {
  try {
    return getCmsConfig().ops ?? []
  } catch {
    return []
  }
}

/**
 * Every agent tool: the built-in `opSchemas` plus app ops marked `agent`.
 * Client-safe, so in-page WebMCP registers the same list the server serves.
 */
export function agentOpSchemas(): Array<OpSchema> {
  return [
    ...opSchemas,
    ...configuredOps().flatMap((op) =>
      op.agent
        ? [
            {
              name: op.name,
              description: op.description,
              inputSchema: op.input as z.ZodTypeAny,
              kind: op.agent.kind,
            },
          ]
        : [],
    ),
  ]
}

const docFields = z.record(z.string(), z.unknown())

/** The object form of `where` (validated in full by `queryDocuments`). */
export const whereInput = z
  .record(z.string(), z.unknown())
  .describe(
    'Field filters. Keys are field names or dotted paths (`seo.title`). A value matches equal; an array matches any; null matches missing; an object applies operators (eq, ne, gt, gte, lt, lte, in, nin, contains, startsWith, exists), e.g. { "rank": { "gte": 3 } }. Group with "and"/"or" (arrays) and "not" (object).',
  )

export const sortInput = z.object({
  field: z.string(),
  dir: z.enum(['asc', 'desc']).optional(),
})

/**
 * Which relation paths to populate: every one (`true`), none (`false`), or
 * the listed paths and the relation paths under them (`['author', 'blocks']`).
 */
export type PopulateSelection = boolean | ReadonlyArray<string>

const populateSelection = z.union([
  z.boolean(),
  z.array(z.string().min(1)).max(64),
])

const POPULATE_HELP =
  'Related documents come back under `relations`, keyed by relation field path (`author`, `blocks.2.author`), depth 1 (their own relations stay ids). Missing and unreadable targets are null, and dropped from arrays. `false` returns ids only; an array of paths selects those relations (and the ones under them).'

const populateInput = populateSelection
  .default(true)
  .describe(`${POPULATE_HELP} Default true.`)

/** The agent tools' list and search default: ids only, unless asked. */
const agentPopulateInput = populateSelection
  .default(false)
  .describe(`${POPULATE_HELP} Default false: ids only, to keep results small.`)

/**
 * The `get` bag: one document by `id` or by `locator`, never both. What the
 * reader sees (published only, or the working copy) comes from the access
 * context, not the bag.
 */
export const getInput = z
  .object({
    collection: z.string().min(1).describe('Collection name, e.g. "post".'),
    id: z
      .string()
      .min(1)
      .optional()
      .describe('The document id. Give `id` or `locator`, not both.'),
    locator: z
      .string()
      .optional()
      .describe(
        'The document’s locator: its slug (a nested slug keeps its "/", e.g. "guides/intro"), or its id when it has no slug; "/" or "" is the collection root. Leading, trailing and doubled slashes are ignored. Give `id` or `locator`, not both.',
      ),
    locale: z
      .string()
      .optional()
      .describe(
        'With `locator`: the locale to look it up in (locators are per locale). Without it, the default locale is tried first.',
      ),
    staged: z
      .boolean()
      .optional()
      .describe(
        'Preview and edit readers: `false` reads the committed document without its staged changes, for a read that feeds a write. A live reader never sees staged changes.',
      ),
    populate: populateInput,
  })
  .refine((v) => (v.id === undefined) !== (v.locator === undefined), {
    message: 'Give exactly one of `id` or `locator`.',
  })

/** The `list` bag. Visibility comes from the access context, not the bag. */
export const listInput = z.object({
  collection: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Collection name, e.g. "post". Omit to list every collection the reader may read.',
    ),
  locale: z
    .string()
    .optional()
    .describe('Only documents in this locale (a BCP-47 code, e.g. "en").'),
  where: whereInput.optional(),
  sort: sortInput.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(500)
    .default(100)
    .describe('Page size, 1–500. Default 100.'),
  offset: z.coerce.number().int().min(0).optional(),
  cursor: z
    .string()
    .optional()
    .describe('`nextCursor` from the previous page of the same query.'),
  populate: populateInput,
})

/** Related documents by relation field path (`author`, `blocks.2.author`). */
export type Relations = Record<string, Doc | Array<Doc> | null>

/** `get`'s options: `collection` plus exactly one of `id` or `locator`. */
export type GetOptions<C extends string = string> = {
  collection: C
  /** `false`: the committed document, without staged changes (see `getInput`). */
  staged?: boolean
  locale?: string
  /** Default `true`. */
  populate?: PopulateSelection
} & ({ id: string; locator?: never } | { locator: string; id?: never })

/** `list`'s options (see `listInput`). */
export interface ListOptions<C extends string = string> {
  collection?: C
  locale?: string
  where?: z.input<typeof whereInput>
  sort?: z.input<typeof sortInput>
  limit?: number
  offset?: number
  cursor?: string
  /** Default `true`. */
  populate?: PopulateSelection
}

/** One document as `get` and `list` return it. */
export interface ReadResult<TDoc = Doc, C extends string = string> {
  id: string
  /**
   * The document's locator in the requested locale (or its own), next to
   * `id`: what `get({ collection, locator })` finds it by. `''` is the
   * collection root; `null` when its `locatorStrategy` gives none.
   */
  locator: string | null
  collection: C
  doc: TDoc
  /**
   * The related documents the reader may see, when populated (the default).
   * Read them with `related(result, path)`.
   */
  relations?: Relations
}

/** One page of `list`. */
export interface ListResult<TDoc = Doc, C extends string = string> {
  items: Array<ReadResult<TDoc, C>>
  total: number
  /** Pass as `cursor` to read the next page; absent on the last page. */
  nextCursor?: string
}

/**
 * The canonical read vocabulary. Each transport derives its name from this
 * registry: the store (`cmsAs(cms, ctx).get`), HTTP and Start (`get`), the
 * client (`client.get`) and the agent tools (`get_document`, via
 * `agentToolName`). Full-text search stays its own verb
 * (`search_documents`). `agentInput` carries the agent tools' one
 * difference: `list_documents` returns ids unless the agent asks for
 * relations.
 */
export const readVerbs = [
  {
    name: 'get',
    noun: 'document',
    description:
      'Read one document by collection and id, or by collection and locator (its slug). Returns { id, collection, doc, relations }, or null when it is missing or not visible to the reader. A live reader sees the published version; preview and edit readers see the working copy, staged changes included. Populated by default: the documents its relation fields point to come back under relations (pass populate: false for ids only).',
    input: getInput,
    agentInput: getInput,
  },
  {
    name: 'list',
    noun: 'documents',
    description:
      'List documents of one collection (or of every collection the reader may read), with field filters, sort, and paging. Returns { items: [{ id, collection, doc, relations }], total, nextCursor? }. A live reader sees published documents only. Populated by default (pass populate: false for ids only).',
    agentDescription:
      'List documents of one collection (or of every collection the reader may read), with field filters, sort, and paging. Returns { items: [{ id, collection, doc }], total, nextCursor? }. A live reader sees published documents only. Relation fields are ids only unless you pass populate (true, or the relation paths you need).',
    input: listInput,
    agentInput: listInput.extend({ populate: agentPopulateInput }),
  },
] as const

export type ReadVerbName = (typeof readVerbs)[number]['name']

/**
 * The `save` bag: a patch of top-level fields merged onto the writer's
 * working copy (their own open change set, else the live document). A field
 * set to `null` is cleared. A missing document is created.
 */
export const saveInput = z.object({
  collection: z.string().min(1).describe('Collection name, e.g. "post".'),
  id: z
    .string()
    .min(1)
    .describe('The document id: url-safe, lowercase and hyphenated.'),
  doc: docFields.describe(
    'The fields to change. Fields you leave out keep their current values.',
  ),
  create: z
    .boolean()
    .optional()
    .describe(
      'Only create: fail with CONFLICT when the document already exists.',
    ),
  publish: z
    .boolean()
    .optional()
    .describe(
      'For a published document: put the changes live now instead of saving them as a draft. Needs publish rights; ignored for agents.',
    ),
  expectedRevision: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'The live `_revision` you loaded (0 for none): CONFLICT if it moved.',
    ),
  expectedPendingVersion: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'The open change set’s version you loaded (0 for none): CONFLICT if it moved.',
    ),
  instruction: z
    .string()
    .optional()
    .describe(
      'Short note on what was requested, shown in the review queue and the revision history.',
    ),
})

/** The `act` bag: one of the actions the document's strategy offers. */
export const actInput = z.object({
  collection: z.string().min(1).describe('Collection name, e.g. "post".'),
  id: z.string().min(1).describe('The document id.'),
  action: z
    .string()
    .min(1)
    .describe(
      'An action from the document’s `availableActions`, e.g. `approve`, `reject`, `discard`, `schedule`, or a custom step such as `approve:legal`.',
    ),
  publishAt: z
    .string()
    .nullable()
    .optional()
    .describe('`schedule`: an ISO 8601 time to go live, or null to clear it.'),
  reason: z
    .string()
    .max(2000)
    .optional()
    .describe('Why, for the audit trail (a rejection’s reason).'),
  expectedVersion: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'The open change set’s version you loaded: CONFLICT if it moved.',
    ),
})

/** `save`'s options (see `saveInput`). */
export type SaveOptions<C extends string = string> = Omit<
  z.input<typeof saveInput>,
  'collection'
> & { collection: C }

/** `act`'s options (see `actInput`). */
export type ActOptions<C extends string = string> = Omit<
  z.input<typeof actInput>,
  'collection'
> & { collection: C }

/** Where a document stands after a write, as its strategy describes it. */
export interface WriteState {
  /** The strategy's label for the state (`Published`, `Draft`, `Pending Review`, …). */
  label: string
  /** Whether the live document is published. */
  published: boolean
  /** The live `_revision`; 0 when nothing is live yet. Send it as `expectedRevision`. */
  revision: number
  /** The open change set, or `null`. Send `version` as `expectedPendingVersion`. */
  changeSet: {
    id: string
    version: number
    /** Which door opened it: `agent`, `review` (an author's save) or `draft`. */
    source: PendingSource
    /** When the scheduler publishes it, if scheduled. */
    publishAt: string | null
  } | null
}

/**
 * What `save` and `act` return: the writer's working copy, where the
 * document stands, and what the writer can do next. `doc` is the next
 * baseline for an editor; `state` holds the versions its next save sends.
 */
export interface WriteResult<TDoc = Doc> {
  id: string
  collection: string
  /** The working copy as the writer now sees it (the open change set, else live), redacted. */
  doc: TDoc
  state: WriteState
  availableActions: Array<ActionDescriptor>
}

/** What `act` returns: as `WriteResult`, with `doc` `null` once the document is gone (a rejected create, an applied delete). */
export type ActResult<TDoc = Doc> = Omit<WriteResult<TDoc>, 'doc'> & {
  doc: TDoc | null
}

/**
 * The canonical write vocabulary, beside `readVerbs`. Each transport derives
 * its name from this registry: the store (`cmsAs(cms, ctx).save`), HTTP and
 * Start (`save`), the client (`client.save`) and, for verbs with `agent`,
 * the agent tools (`save_document`, via `agentToolName`). Every write is an
 * action of the document's state strategy: `save` is the `edit`, `draft` or
 * `submit` action the writer's rights choose; `act` runs any other action.
 */
export const writeVerbs = [
  {
    name: 'save',
    noun: 'document',
    agent: true,
    description:
      'Create or change a document. `doc` holds only the fields to change; the rest keep their values. An agent’s save is staged for human approval in the review queue; a person’s save goes live, becomes a draft, or is submitted for review, as their rights and the collection’s workflow decide. Returns { id, collection, doc, state, availableActions }.',
    input: saveInput,
  },
  {
    name: 'act',
    noun: 'document',
    agent: false,
    description:
      'Run one of the actions the document’s workflow offers you (its `availableActions`): approve, reject, discard, schedule, or a custom step. Saving content is `save`. Returns { id, collection, doc, state, availableActions }, with doc null once the document is gone.',
    input: actInput,
  },
] as const

export type WriteVerbName = (typeof writeVerbs)[number]['name']

/** The agent tool name of a verb: `get` → `get_document`, `list` → `list_documents`, `save` → `save_document`. */
export function agentToolName(verb: { name: string; noun: string }): string {
  return `${verb.name}_${verb.noun}`
}

export const opSchemas: Array<OpSchema> = [
  {
    name: 'list_collections',
    kind: 'read',
    description:
      'List the content collections (e.g. page, post) and the fields each one has.',
    inputSchema: z.object({}),
  },
  ...readVerbs.map((verb): OpSchema => ({
    name: agentToolName(verb),
    kind: 'read',
    description:
      'agentDescription' in verb ? verb.agentDescription : verb.description,
    inputSchema: verb.agentInput,
  })),
  ...writeVerbs.flatMap((verb): Array<OpSchema> =>
    verb.agent
      ? [
          {
            name: agentToolName(verb),
            kind: 'write',
            description: verb.description,
            inputSchema: verb.input,
          },
        ]
      : [],
  ),
  {
    name: 'read_document',
    kind: 'read',
    description:
      'Deprecated: use get_document. Read the full contents of one document by collection and id.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
    }),
  },
  {
    name: 'create_document',
    kind: 'write',
    description:
      'Deprecated: use save_document with create: true. Propose creating a new document. The write is STAGED for human approval and is not published until a person approves it in the review queue. Provide a url-safe id (lowercase, hyphenated) and every field for the collection.',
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
    kind: 'write',
    description:
      'Deprecated: use save_document, which takes only the changed fields. Propose updating an existing document. Read it first, then send the COMPLETE updated document (every field, not just the changed ones). The write is STAGED for human approval.',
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
    kind: 'read',
    description:
      'List the historical revision tree for a document, ordered newest revision first.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
    }),
  },
  {
    name: 'restore_revision',
    kind: 'write',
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
    kind: 'write',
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
    kind: 'read',
    description:
      'List all locale variants (canonical document and linked translations) for a document.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
    }),
  },
  {
    name: 'delete_document',
    kind: 'write',
    description:
      'Propose deleting an existing document by collection and id. This is a reversible soft delete: once approved the document moves to the trash and can be restored. Staged for human approval in the review queue.',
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
    name: 'restore_document',
    kind: 'write',
    description:
      'Propose restoring a soft-deleted (trashed) document, bringing it back out of the trash. Staged for human approval in the review queue.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      instruction: z
        .string()
        .optional()
        .describe('Short note on why this document is being restored.'),
    }),
  },
  {
    name: 'unpublish_document',
    kind: 'write',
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
    name: 'assign_document',
    kind: 'write',
    description:
      'Assign a document to a user (by user id), or unassign it with an empty string. Commits immediately (audited and revisioned); it is not a staged change.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      assignee: z.string().describe('User id to assign to, or "" to unassign.'),
    }),
  },
  {
    name: 'list_comments',
    kind: 'read',
    description:
      'List the editorial comments on a document, oldest first. Each has id, author, body, fieldPath, parentId (for threaded replies), resolved state, and timestamps.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
    }),
  },
  {
    name: 'add_comment',
    kind: 'write',
    description:
      'Add an editorial comment (or threaded reply) to a document, optionally pinned to a field path. Comments are feedback, not content: adding one does not change the document and is not a staged change.',
    inputSchema: z.object({
      collection: z.string(),
      id: z.string(),
      body: z.string().min(1).describe('The comment text.'),
      fieldPath: z
        .string()
        .optional()
        .describe(
          'Optional dotted field path the comment annotates, e.g. "seo.title".',
        ),
      parentId: z
        .string()
        .optional()
        .describe('Id of the comment this replies to (threading).'),
    }),
  },
  {
    name: 'search_documents',
    kind: 'read',
    description:
      'Search and filter documents across one or all collections by text query, field filters, locale, and published status. Relation fields are ids only unless you pass populate (true, or the relation paths you need).',
    inputSchema: z.object({
      collection: z.string().optional(),
      query: z
        .string()
        .optional()
        .describe(
          'Case-insensitive search query matching title, id, or content.',
        ),
      where: whereInput.optional(),
      sort: sortInput.optional(),
      locale: z.string().optional(),
      mode: z
        .enum(['live', 'preview', 'edit'])
        .optional()
        .describe(
          '`live` searches published documents only. A mode wider than the caller’s own is ignored.',
        ),
      limit: z.number().int().min(1).max(500).optional(),
      offset: z.number().int().min(0).optional(),
      cursor: z
        .string()
        .optional()
        .describe('`nextCursor` from the previous page of the same query.'),
      populate: agentPopulateInput,
    }),
  },
  {
    name: 'listSkills',
    kind: 'read',
    description:
      'List available TanStack CMS Integration Skills (replacing WordPress plugins like Contact Form 7, Yoast SEO, ACF/FacetWP, and Redirection) that can be proposed for installation.',
    inputSchema: z.object({
      wpPlugin: z
        .string()
        .optional()
        .describe(
          'Optional WordPress plugin slug (e.g. "contact-form-7", "wordpress-seo") to filter matching skills.',
        ),
    }),
  },
  {
    name: 'proposeSkillInstall',
    kind: 'write',
    description:
      'Propose installing a TanStack CMS Integration Skill (e.g. "forms-lead-capture", "seo-autonomous", "faceted-directory", "redirects-and-broken-links"). Stages collection schemas, persistent schedules, and UI blocks for human approval in the review queue.',
    inputSchema: z.object({
      skillId: z
        .string()
        .min(1)
        .describe(
          'Skill ID or slug, e.g. "forms-lead-capture" or "@tanstack/skill-forms-lead-capture".',
        ),
      collectionName: z
        .string()
        .optional()
        .describe(
          'Optional custom collection name (e.g. "catering_leads" instead of "form_submissions").',
        ),
      collectionLabel: z
        .string()
        .optional()
        .describe('Optional human-readable label for the collection.'),
      targetPageId: z
        .string()
        .optional()
        .describe(
          'Optional page document ID (e.g. "contact") to embed a block such as formEmbed.',
        ),
      formSlug: z
        .string()
        .optional()
        .describe('Optional form slug when embedding a form block.'),
    }),
  },
]
