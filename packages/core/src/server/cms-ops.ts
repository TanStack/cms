/**
 * Server-side handlers for the CMS operations declared in `../ops`.
 *
 * `runOp(name, input, actor)` is the one place every agent surface funnels
 * through — the content agent, the HTTP MCP server, and the `/api/cms` RPC
 * (WebMCP). `actor` is recorded on staged writes so the review queue and audit
 * trail show who proposed each change.
 *
 * Server-only.
 */
import { CmsError } from '../errors'
import { configuredOps, opSchemas } from '../ops'
import { getCmsConfig } from '../config'
import { canAccessCollection } from '../lib/access'
import { accessibleCollections, protectWrite, redactDoc } from './access'
import {
  assertCollectionAccess,
  currentSession,
  requirePermission,
  resolveSession,
} from './auth'
import * as store from './store'
import type { CollectionAction, Permission } from '../lib/access'
import type { CmsSession } from '../lib/auth'
import type { CmsOpDefinition } from '../ops'
import type { Doc } from '../schema'

async function readOrPending(collection: string, id: string) {
  const doc = (await store.readDocumentWithPending(collection, id)).doc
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

/**
 * Agent tools that need more than `content.write`, mirroring the human ops:
 * proposing a delete needs delete rights, proposing an unpublish needs publish rights.
 */
const TOOL_ACCESS: Record<
  string,
  { permission: Permission; action: CollectionAction }
> = {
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
      const existing = await store.readDocument('page', input.targetPageId)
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
    run: (input, ctx) =>
      dispatch(schema.name, input, ctx.actor, currentSession()),
  }),
)

/** Every agent tool as an operation: the built-ins plus app ops marked `agent`. */
export function agentOps(): Array<CmsOpDefinition> {
  return [...builtInAgentOps, ...configuredOps().filter((op) => op.agent)]
}

/**
 * Run an agent operation. When a session is bound (`runWithSession`, which
 * every transport does), the op's permission and collection access are
 * enforced, unwritable fields are preserved, and unreadable fields are
 * redacted.
 */
export async function runOp(
  name: string,
  input: unknown,
  actor: string,
): Promise<unknown> {
  const op = agentOps().find((o) => o.name === name)
  if (!op) throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  const parsed = op.input.safeParse(input ?? {})
  if (!parsed.success) {
    throw new CmsError('Invalid input.', 'BAD_REQUEST', {
      issues: parsed.error.issues,
    })
  }
  const data = parsed.data as { collection?: unknown } | undefined
  const kind = op.agent?.kind ?? 'read'
  const session = currentSession()
  if (session) {
    if (op.access !== 'public') await requirePermission(op.access, session)
    if (typeof data?.collection === 'string') {
      const ref = data as { collection: string; id?: string; doc?: Doc }
      const existing = ref.id
        ? ((await store.readDocument(ref.collection, ref.id)) ??
          (await store.readDocumentWithPending(ref.collection, ref.id)).doc)
        : undefined
      assertCollectionAccess(
        session,
        data.collection,
        name === 'create_document' && existing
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
  })
}

function visible(session: CmsSession | undefined) {
  return session ? accessibleCollections(session, 'read') : undefined
}

function redact<T extends Doc | null | undefined>(
  session: CmsSession | undefined,
  collection: string,
  doc: T,
): T {
  return session ? redactDoc(collection, doc, session) : doc
}

async function dispatch(
  name: string,
  // oxlint-disable-next-line no-explicit-any -- see runOp
  input: any,
  actor: string,
  session: CmsSession | undefined,
): Promise<unknown> {
  switch (name) {
    case 'list_collections': {
      const allowed = visible(session)
      const all = store.listCollectionsMeta()
      return allowed ? all.filter((c) => allowed.includes(c.name)) : all
    }

    case 'list_documents':
      return store.listDocuments(input?.collection, {
        locale: input?.locale,
        limit: input?.limit,
        offset: input?.offset,
        collections: visible(session),
        session,
      })

    case 'read_document':
      return redact(
        session,
        input.collection,
        await readOrPending(input.collection, input.id),
      )

    case 'create_document': {
      const doc = session
        ? protectWrite(input.collection, input.doc ?? {}, null, session)
        : input.doc
      const pending = await store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'create',
        doc,
        actor,
        instruction: input.instruction,
      })
      return {
        ...staged(pending, QUEUED),
        resultingDocument: redact(session, input.collection, pending.after),
      }
    }

    case 'update_document': {
      const existing = await readOrPending(input.collection, input.id)
      const merged = { ...existing, ...input.doc }
      const pending = await store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'update',
        doc: session
          ? protectWrite(input.collection, merged, existing, session)
          : merged,
        actor,
        instruction: input.instruction,
      })
      return {
        ...staged(pending, QUEUED),
        resultingDocument: redact(session, input.collection, pending.after),
      }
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
      const pending = (await store.restoreDocument(
        input.collection,
        input.id,
        { actor, stage: true, instruction: input.instruction },
      )) as store.Pending
      return {
        ...staged(
          pending,
          'Restore staged for human approval in the review queue.',
        ),
        resultingDocument: redact(session, input.collection, pending.after),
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

    case 'search_documents': {
      const result = await store.queryDocuments({
        collection: input?.collection,
        collections: visible(session),
        query: input?.query,
        locale: input?.locale,
        publishedOnly: input?.publishedOnly,
        where: input?.where,
        sort: input?.sort,
        limit: input?.limit,
        offset: input?.offset,
        cursor: input?.cursor,
        ...(session ? { session } : {}),
      })
      return result
    }

    case 'list_revisions': {
      const revisions = await store.listRevisions(input.collection, input.id)
      return session
        ? revisions
            .filter((r) =>
              canAccessCollection(
                session,
                getCmsConfig().collections[input.collection],
                'read',
                r.doc,
              ),
            )
            .map((r) => ({
              ...r,
              doc: redactDoc(input.collection, r.doc, session),
            }))
        : revisions
    }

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
        resultingDocument: redact(session, input.collection, pending.after),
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
      return store.listTranslations(input.collection, input.id, session)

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
