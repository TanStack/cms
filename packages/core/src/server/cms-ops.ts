/**
 * Server-side handlers for the CMS operations declared in `../ops`.
 *
 * `runOp(name, input, actor, access)` is the one place every agent surface
 * funnels through — the content agent, the HTTP MCP server, and the
 * `/api/cms` RPC (WebMCP). `actor` is recorded on staged writes so the review
 * queue and audit trail show who proposed each change; `access` is the
 * agent's context, which every read derives its visibility from. There is
 * no default: a call without a context is refused.
 *
 * Server-only.
 */
import { CmsError } from '../errors'
import { configuredOps, opSchemas, validateWithStandardSchema } from '../ops'
import { getCmsConfig } from '../config'
import {
  bypassesRules,
  canReadCollection,
  isAccessContext,
  narrowMode,
  redactFor,
  systemContext,
  withMode,
} from './access-context'
import {
  assertCollectionAccess,
  requirePermission,
  resolveSession,
} from './auth'
import * as store from './store'
import type { AccessContext } from './access-context'
import type { CollectionAction, Permission } from '../lib/access'
import type { CmsOpDefinition } from '../ops'
import type { Doc } from '../schema'

/** Tool targets; each tool checks the agent's access itself. */
const TOOL_READ = systemContext('agent tool target')

async function readOrPending(collection: string, id: string) {
  const doc = (await store.readDocumentWithPendingAs(TOOL_READ, collection, id))
    .doc
  if (!doc) {
    throw new CmsError(
      `No ${collection} document with id "${id}".`,
      'NOT_FOUND',
    )
  }
  return doc
}

function staged(pending: store.Pending, status: string) {
  return {
    staged: true,
    pendingId: pending.id,
    pendingVersion: pending.version,
    collection: pending.collection,
    id: pending.docId,
    changeType: pending.type,
    status,
  }
}

const QUEUED = 'Staged for human approval in the review queue.'

/** The deprecated `create_document` / `update_document` result. */
function stagedToolResult(
  ctx: AccessContext,
  saved: store.SaveOutcome,
  actor: string,
  input: { collection: string; id: string; instruction?: string },
) {
  if (!saved.submitted)
    throw new CmsError('The write was not staged.', 'CONFLICT')
  const pending = store.stagedPending(
    {
      collection: input.collection,
      docId: input.id,
      actor,
      instruction: input.instruction,
    },
    saved.submitted,
  )
  return {
    ...staged(pending, QUEUED),
    resultingDocument: redactFor(ctx, input.collection, pending.after),
  }
}

/**
 * Agent tools that need more than `content.write`, mirroring the human ops:
 * proposing a delete needs delete rights, proposing an unpublish needs publish rights.
 */
const TOOL_ACCESS: Record<
  string,
  { permission: Permission; action: CollectionAction }
> = {
  save_document: { permission: 'content.write', action: 'create' },
  create_document: { permission: 'content.write', action: 'create' },
  update_document: { permission: 'content.write', action: 'update' },
  delete_document: { permission: 'content.delete', action: 'delete' },
  restore_document: { permission: 'content.delete', action: 'delete' },
  unpublish_document: { permission: 'content.publish', action: 'publish' },
  proposeSkillInstall: { permission: 'settings.manage', action: 'create' },
  // Anyone who can read a document can comment on it.
  add_comment: { permission: 'content.read', action: 'read' },
  list_comments: { permission: 'content.read', action: 'read' },
}

export interface CoreSkillSummary {
  id: string
  slug: string
  version: string
  replacesWpPlugins: Array<string>
  description: string
  collections: Array<{
    name: string
    label: string
    titleField: string
    fields: Array<Record<string, unknown>>
  }>
  agentTools: Array<string>
}

const BUILT_IN_SKILLS: ReadonlyArray<CoreSkillSummary> = [
  {
    id: '@tanstack/skill-forms-lead-capture',
    slug: 'forms-lead-capture',
    version: '0.1.0',
    replacesWpPlugins: [
      'contact-form-7',
      'wpforms-lite',
      'wpforms',
      'gravityforms',
      'ninja-forms',
    ],
    description:
      'Lead capture collection, TanStack Form block, durable Postgres outbox notifications, and conversational lead triage.',
    collections: [
      {
        name: 'form_submissions',
        label: 'Form Submissions',
        titleField: 'title',
        fields: [
          {
            name: 'title',
            label: 'Lead Summary',
            type: 'text',
            required: true,
          },
          {
            name: 'formSlug',
            label: 'Form Slug',
            type: 'text',
            defaultValue: 'contact-us',
          },
          { name: 'senderEmail', label: 'Sender Email', type: 'email' },
          {
            name: 'status',
            label: 'Lead Status',
            type: 'select',
            options: ['new', 'contacted', 'qualified', 'archived'],
            defaultValue: 'new',
          },
          {
            name: 'spamScore',
            label: 'Spam Score',
            type: 'number',
            min: 0,
            max: 100,
            defaultValue: 0,
          },
          {
            name: 'message',
            label: 'Message',
            type: 'textarea',
            defaultValue: '',
          },
        ],
      },
    ],
    agentTools: ['queryFormSubmissions', 'triageLeads', 'archiveSpamLeads'],
  },
  {
    id: '@tanstack/skill-seo-autonomous',
    slug: 'seo-autonomous',
    version: '0.1.0',
    replacesWpPlugins: [
      'wordpress-seo',
      'yoast-seo',
      'seo-by-rank-math',
      'rank-math',
      'all-in-one-seo-pack',
    ],
    description:
      'Nested seo field mixin, automated /sitemap.xml and /robots.txt routes, and scheduled autonomous SEO review agent.',
    collections: [],
    agentTools: ['auditSeo', 'proposeSeoImprovements', 'generateSitemap'],
  },
  {
    id: '@tanstack/skill-faceted-directory',
    slug: 'faceted-directory',
    version: '0.1.0',
    replacesWpPlugins: [
      'advanced-custom-fields',
      'advanced-custom-fields-pro',
      'custom-post-type-ui',
      'facetwp',
      'wp-grid-builder',
    ],
    description:
      'Bridges @tanstack/cms-core collections to @tanstack/search-cms and @tanstack/search-ui-react with filterable facets and AI search.',
    collections: [],
    agentTools: ['searchFacetedDirectory', 'configureCollectionFacets'],
  },
  {
    id: '@tanstack/skill-redirects-and-broken-links',
    slug: 'redirects-and-broken-links',
    version: '0.1.0',
    replacesWpPlugins: [
      'redirection',
      'pretty-links',
      'broken-link-checker',
      'safe-redirect-manager',
    ],
    description:
      'Managed redirects collection and automatic afterUpdate 301 redirect creation when a published slug changes.',
    collections: [
      {
        name: 'redirects',
        label: 'Redirects',
        titleField: 'title',
        fields: [
          {
            name: 'title',
            label: 'Redirect Label',
            type: 'text',
            required: true,
          },
          {
            name: 'sourcePath',
            label: 'Source Path',
            type: 'text',
            required: true,
            defaultValue: '/',
          },
          {
            name: 'destinationUrl',
            label: 'Destination URL',
            type: 'text',
            required: true,
            defaultValue: '/',
          },
          {
            name: 'statusCode',
            label: 'Status Code',
            type: 'select',
            options: ['301', '302', '307'],
            defaultValue: '301',
          },
          {
            name: 'hitCount',
            label: 'Hit Count',
            type: 'number',
            min: 0,
            defaultValue: 0,
          },
        ],
      },
    ],
    agentTools: ['listRedirects', 'createRedirect', 'checkBrokenLinks'],
  },
]

export function listSkillsCatalog(options?: {
  wpPlugin?: string
}): Array<CoreSkillSummary> {
  const filter = options?.wpPlugin?.trim().toLowerCase()
  if (!filter) return [...BUILT_IN_SKILLS]
  return BUILT_IN_SKILLS.filter((skill) =>
    skill.replacesWpPlugins.some(
      (plugin) =>
        plugin.toLowerCase().includes(filter) ||
        filter.includes(plugin.toLowerCase()),
    ),
  )
}

export async function proposeSkillInstallOp(
  input: {
    skillId: string
    collectionName?: string
    collectionLabel?: string
    targetPageId?: string
    formSlug?: string
  },
  actor = 'content-agent',
) {
  const normalized = input.skillId.trim()
  const skill = BUILT_IN_SKILLS.find(
    (s) =>
      s.id === normalized ||
      s.slug === normalized ||
      s.id === `@tanstack/skill-${normalized}`,
  )
  if (!skill) {
    throw new CmsError(
      `Unknown integration skill "${input.skillId}".`,
      'NOT_FOUND',
    )
  }

  const schemaProposals = skill.collections.map((col) => {
    const name =
      input.collectionName && skill.collections.length === 1
        ? input.collectionName
        : col.name
    const label =
      input.collectionLabel && skill.collections.length === 1
        ? input.collectionLabel
        : col.label
    return {
      collection: name,
      action: 'create-collection' as const,
      definition: {
        name,
        label,
        titleField: col.titleField,
        fields: col.fields,
      },
    }
  })

  const recordProposals: Array<{
    collection: string
    docId: string
    pendingId?: string
    instruction: string
  }> = []

  if (input.targetPageId) {
    let collectionsConfig: Record<string, unknown> = {}
    try {
      collectionsConfig = getCmsConfig().collections
    } catch {
      collectionsConfig = {}
    }
    const formSlug =
      input.formSlug ?? input.collectionName?.replace(/_/g, '-') ?? 'contact-us'
    const instruction = `Add formEmbed (${formSlug}) block to /${input.targetPageId} page draft`
    if (collectionsConfig.page) {
      const existing = await store.readDocumentAs(
        TOOL_READ,
        'page',
        input.targetPageId,
      )
      const pending = await store.stageWrite({
        collection: 'page',
        docId: input.targetPageId,
        type: existing ? 'update' : 'create',
        doc: {
          ...(existing ?? { title: input.targetPageId, published: true }),
          blocks: [
            ...(Array.isArray(existing?.blocks) ? existing.blocks : []),
            {
              _type: 'formEmbed',
              formSlug,
            },
          ],
        },
        actor,
        instruction,
      })
      recordProposals.push({
        collection: 'page',
        docId: input.targetPageId,
        pendingId: pending.id,
        instruction,
      })
    } else {
      recordProposals.push({
        collection: 'page',
        docId: input.targetPageId,
        instruction,
      })
    }
  }

  return {
    skillId: skill.id,
    skillSlug: skill.slug,
    status: 'staged_for_review' as const,
    summary: `Proposed ${skill.id} for human review.`,
    schemaProposals,
    recordProposals,
    agentToolsExposed: skill.agentTools,
  }
}

/** The built-in agent tools as operations, so every transport can serve them. */
const builtInAgentOps: ReadonlyArray<CmsOpDefinition> = opSchemas.map(
  (schema) => ({
    name: schema.name,
    method: schema.kind === 'read' ? 'GET' : 'POST',
    access:
      TOOL_ACCESS[schema.name]?.permission ??
      (schema.kind === 'write' ? 'content.write' : 'content.read'),
    description: schema.description,
    input: schema.inputSchema,
    agent: { kind: schema.kind },
    run: (input, ctx) => dispatch(schema.name, input, ctx.actor, ctx.access),
  }),
)

/** Every agent tool as an operation: the built-ins plus app ops marked `agent`. */
export function agentOps(): Array<CmsOpDefinition> {
  return [...builtInAgentOps, ...configuredOps().filter((op) => op.agent)]
}

/**
 * Run an agent operation as `access` (an agent's context, usually
 * `accessContext({ session, agent, mode: 'edit' })`). With a session-bearing
 * context the op's permission and collection access are enforced,
 * unwritable fields are preserved, and unreadable fields are redacted; a
 * system context bypasses the rules.
 */
export async function runOp(
  name: string,
  input: unknown,
  actor: string,
  access: AccessContext,
): Promise<unknown> {
  const op = agentOps().find((o) => o.name === name)
  if (!op) throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  if (!isAccessContext(access)) {
    throw new CmsError(
      'runOp needs an access context (accessContext, systemContext, …).',
      'UNAUTHORIZED',
    )
  }
  const ctx = access
  if (ctx.scope) {
    throw new CmsError(
      'Forbidden: a preview context cannot run operations.',
      'FORBIDDEN',
    )
  }
  const parsed = await validateWithStandardSchema(op.input, input ?? {})
  const data = parsed as { collection?: unknown } | undefined
  const kind = op.agent?.kind ?? 'read'
  const session = ctx.session
  if (session) {
    if (op.access !== 'public') await requirePermission(op.access, session)
    if (typeof data?.collection === 'string') {
      const ref = data as { collection: string; id?: string; doc?: Doc }
      const existing = ref.id
        ? ((await store.readDocumentAs(TOOL_READ, ref.collection, ref.id)) ??
          (
            await store.readDocumentWithPendingAs(
              TOOL_READ,
              ref.collection,
              ref.id,
            )
          ).doc)
        : undefined
      assertCollectionAccess(
        session,
        data.collection,
        (name === 'create_document' || name === 'save_document') && existing
          ? 'update'
          : (TOOL_ACCESS[name]?.action ??
              (kind === 'write' ? 'update' : 'read')),
        ref.id ? (existing ?? ref.doc ?? null) : undefined,
      )
    }
  }
  return op.run(data, {
    session: session ?? (await resolveSession()),
    actor,
    access: ctx,
  })
}

function readableCollections(ctx: AccessContext): Array<string> | undefined {
  if (bypassesRules(ctx)) return undefined
  return Object.keys(getCmsConfig().collections).filter((name) =>
    canReadCollection(ctx, name),
  )
}

async function dispatch(
  name: string,
  // oxlint-disable-next-line no-explicit-any -- see runOp
  input: any,
  actor: string,
  ctx: AccessContext,
): Promise<unknown> {
  const session = ctx.session
  switch (name) {
    case 'list_collections': {
      const all = store.listCollectionsMeta()
      return bypassesRules(ctx)
        ? all
        : all.filter((c) => canReadCollection(ctx, c.name))
    }

    case 'list_documents':
      return store.listAs(ctx, { ...input, populate: input?.populate ?? false })

    case 'get_document':
      return store.getAs(ctx, input)

    case 'read_document': {
      const found = await store.getAs(withMode(ctx, 'edit'), {
        collection: input.collection,
        id: input.id,
        populate: false,
      })
      if (!found) {
        throw new CmsError(
          `No ${input.collection} document with id "${input.id}".`,
          'NOT_FOUND',
        )
      }
      return found.doc
    }

    case 'save_document':
      return (await store.runSave(ctx, input, { by: actor, door: 'agent' }))
        .result

    case 'create_document': {
      const saved = await store.runSave(
        ctx,
        {
          collection: input.collection,
          id: input.id,
          doc: input.doc ?? {},
          instruction: input.instruction,
        },
        { by: actor, door: 'agent', base: 'empty' },
      )
      return stagedToolResult(ctx, saved, actor, input)
    }

    case 'update_document': {
      await readOrPending(input.collection, input.id)
      const saved = await store.runSave(
        ctx,
        {
          collection: input.collection,
          id: input.id,
          doc: input.doc,
          instruction: input.instruction,
        },
        { by: actor, door: 'agent' },
      )
      return stagedToolResult(ctx, saved, actor, input)
    }

    case 'delete_document': {
      const pending = (await store.deleteDocument(input.collection, input.id, {
        actor,
        stage: true,
        instruction: input.instruction,
      })) as store.Pending
      return staged(
        pending,
        'Deletion staged for human approval in the review queue.',
      )
    }

    case 'restore_document': {
      const pending = (await store.restoreDocument(input.collection, input.id, {
        actor,
        stage: true,
        instruction: input.instruction,
      })) as store.Pending
      return {
        ...staged(
          pending,
          'Restore staged for human approval in the review queue.',
        ),
        resultingDocument: redactFor(ctx, input.collection, pending.after),
      }
    }

    case 'unpublish_document': {
      const pending = (await store.unpublishDocument(
        input.collection,
        input.id,
        {
          actor,
          stage: true,
          instruction: input.instruction,
        },
      )) as store.Pending
      return staged(
        pending,
        'Unpublish staged for human approval in the review queue.',
      )
    }

    case 'search_documents':
      return store.queryDocumentsAs(narrowMode(ctx, input?.mode), {
        collection: input?.collection,
        collections: readableCollections(ctx),
        query: input?.query,
        locale: input?.locale,
        where: input?.where,
        sort: input?.sort,
        limit: input?.limit,
        offset: input?.offset,
        cursor: input?.cursor,
        populate: input?.populate,
      })

    case 'list_revisions':
      return store.listRevisionsAs(ctx, input.collection, input.id)

    case 'restore_revision': {
      const pending = (await store.restoreRevision(
        input.collection,
        input.id,
        input.revision,
        { actor, stage: true, ...(session ? { session } : {}) },
      )) as store.Pending
      return {
        ...staged(
          pending,
          'Revision restore staged for human approval in the review queue.',
        ),
        resultingDocument: redactFor(ctx, input.collection, pending.after),
      }
    }

    case 'schedule_document': {
      const pending = (await store.scheduleDocument(
        input.collection,
        input.id,
        input.publishAt ?? '',
        { actor, stage: true },
      )) as store.Pending
      return staged(
        pending,
        'Schedule change staged for human approval in the review queue.',
      )
    }

    case 'list_translations':
      return store.listTranslationsAs(ctx, input.collection, input.id)

    case 'listSkills':
      return listSkillsCatalog({ wpPlugin: input?.wpPlugin })

    case 'proposeSkillInstall':
      return proposeSkillInstallOp(input, actor)

    case 'assign_document': {
      const doc = await store.assignDocument({
        collection: input.collection,
        docId: input.id,
        assignee: input.assignee ?? '',
        ...(session?.user ? {} : { actor }),
        ...(session ? { session } : {}),
      })
      return { ok: true, assignee: input.assignee || null, document: doc }
    }

    case 'list_comments':
      return store.listComments(input.collection, input.id, session)

    case 'add_comment': {
      // The author is the session user when there is one; fall back to the
      // transport actor (e.g. `api`, `mcp`) for an unauthenticated caller.
      const comment = await store.addComment({
        collection: input.collection,
        docId: input.id,
        body: input.body,
        fieldPath: input.fieldPath ?? null,
        parentId: input.parentId ?? null,
        ...(session?.user ? {} : { author: actor }),
        ...(session ? { session } : {}),
      })
      return comment
    }

    default:
      throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  }
}
