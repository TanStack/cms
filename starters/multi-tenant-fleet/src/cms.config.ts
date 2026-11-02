import { z } from 'zod'
import {
  CmsError,
  defineCms,
  defineCollection,
  defineOp,
} from '@tanstack/cms-core'
import {
  commitDocument,
  queryDocumentSummaries,
  queryDocuments,
  readDocument,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'

export interface TenantActor {
  actorId: string
  role: 'super-admin' | 'tenant-admin'
  tenantId?: string
}

export const crossTenantAuditLog: Array<{
  actorId: string
  action: string
  targetTenantId: string
}> = []

function resolveTenantActor(request?: Request): TenantActor {
  const header = request?.headers.get('x-tenant-actor')
  if (!header) {
    throw new CmsError('Missing x-tenant-actor header.', 'UNAUTHORIZED')
  }
  if (header === 'super-admin') {
    return { actorId: 'super-admin', role: 'super-admin' }
  }
  if (header.startsWith('tenant:')) {
    const tenantId = header.slice('tenant:'.length).trim()
    if (!tenantId) {
      throw new CmsError('Invalid tenant actor.', 'UNAUTHORIZED')
    }
    return {
      actorId: `admin@${tenantId}`,
      role: 'tenant-admin',
      tenantId,
    }
  }
  throw new CmsError('Unknown actor.', 'FORBIDDEN')
}

/**
 * Seam S8: Tenant scoping is enforced at the query layer from the authenticated
 * actor's tenant — never by trusting a client-supplied `tenantId` parameter.
 */
function effectiveTenantId(
  actor: TenantActor,
  requestedTenantId?: string,
): string {
  if (actor.role === 'tenant-admin') {
    if (requestedTenantId && requestedTenantId !== actor.tenantId) {
      throw new CmsError(
        `Cross-tenant access denied: actor for "${actor.tenantId}" cannot access "${requestedTenantId}".`,
        'FORBIDDEN',
      )
    }
    return actor.tenantId!
  }
  if (!requestedTenantId) {
    throw new CmsError(
      'super-admin must specify targetTenantId explicitly for audited access.',
      'BAD_REQUEST',
    )
  }
  crossTenantAuditLog.push({
    actorId: actor.actorId,
    action: 'cross-tenant-access',
    targetTenantId: requestedTenantId,
  })
  return requestedTenantId
}

export function registerMultiTenantFleetCms(
  options: { dataDir?: string } = {},
) {
  crossTenantAuditLog.length = 0

  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      try {
        const actor = resolveTenantActor(request)
        return {
          id: actor.actorId,
          name: actor.actorId,
          role: actor.role === 'super-admin' ? 'admin' : 'editor',
        }
      } catch {
        return null
      }
    },
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: {
      tenantSite: defineCollection({
        name: 'tenantSite',
        label: 'Tenant Sites',
        titleField: 'domain',
        fields: [
          {
            name: 'tenantId',
            label: 'Tenant ID',
            type: 'text',
            required: true,
          },
          { name: 'domain', label: 'Domain', type: 'text', required: true },
          { name: 'theme', label: 'Theme', type: 'text', required: true },
        ],
      }),
      tenantPage: defineCollection({
        name: 'tenantPage',
        label: 'Tenant Pages',
        titleField: 'title',
        fields: [
          {
            name: 'tenantId',
            label: 'Tenant ID',
            type: 'text',
            required: true,
          },
          { name: 'title', label: 'Page Title', type: 'text', required: true },
          { name: 'slug', label: 'Slug', type: 'text', required: true },
          { name: 'body', label: 'Body', type: 'richtext' },
        ],
      }),
      tenantAsset: defineCollection({
        name: 'tenantAsset',
        label: 'Tenant Media Assets',
        titleField: 'filename',
        fields: [
          {
            name: 'tenantId',
            label: 'Tenant ID',
            type: 'text',
            required: true,
          },
          { name: 'filename', label: 'Filename', type: 'text', required: true },
          { name: 'url', label: 'Asset URL', type: 'url', required: true },
        ],
      }),
    },
    ops: [
      defineOp({
        name: 'provisionTenantFromTemplate',
        method: 'POST',
        access: 'settings.manage',
        description:
          'Super-admin only: provision a new tenant site and starter home page from the agency fleet template.',
        input: z.object({
          tenantId: z.string().min(1),
          domain: z.string().min(1),
          theme: z.string().default('agency-default'),
        }),
        run: async (input, ctx) => {
          const actor = resolveTenantActor(ctx.request)
          if (actor.role !== 'super-admin') {
            throw new CmsError(
              'Only super-admin may provision a new tenant.',
              'FORBIDDEN',
            )
          }
          const tenantId = effectiveTenantId(actor, input.tenantId)
          await commitDocument('tenantSite', `site-${tenantId}`, {
            tenantId,
            domain: input.domain,
            theme: input.theme,
            published: true,
          })
          await commitDocument('tenantPage', `${tenantId}--home`, {
            tenantId,
            title: `Welcome to ${input.domain}`,
            slug: 'home',
            body: `Starter page provisioned for ${tenantId}.`,
            published: true,
          })
          return { provisioned: true, tenantId, domain: input.domain }
        },
      }),
      defineOp({
        name: 'listTenantPages',
        method: 'GET',
        access: 'content.read',
        description:
          'Query-scoped page listing (Seam S8): enforces tenantId filter from actor context.',
        input: z.object({
          targetTenantId: z.string().optional(),
          search: z.string().optional(),
        }),
        run: async (input, ctx) => {
          const actor = resolveTenantActor(ctx.request)
          const tenantId = effectiveTenantId(actor, input.targetTenantId)
          if (input.search) {
            const searched = await queryDocumentSummaries({
              collection: 'tenantPage',
              search: input.search,
              columns: ['tenantId', 'title', 'slug'],
            })
            return {
              items: searched.items.filter(
                (i) => i.values?.tenantId === tenantId,
              ),
            }
          }
          const res = await queryDocuments({
            collection: 'tenantPage',
            where: { tenantId },
            limit: 100,
          })
          return { items: res.items }
        },
      }),
      defineOp({
        name: 'readTenantPage',
        method: 'GET',
        access: 'content.read',
        description:
          'Read one tenant page by ID, refusing cross-tenant reads even when the document ID is guessed (Seam S8).',
        input: z.object({
          pageId: z.string(),
          targetTenantId: z.string().optional(),
        }),
        run: async (input, ctx) => {
          const actor = resolveTenantActor(ctx.request)
          const tenantId = effectiveTenantId(actor, input.targetTenantId)
          const doc = await readDocument('tenantPage', input.pageId)
          if (!doc || doc.tenantId !== tenantId) {
            throw new CmsError('Page not found in tenant.', 'NOT_FOUND')
          }
          return doc
        },
      }),
      defineOp({
        name: 'listTenantAssets',
        method: 'GET',
        access: 'content.read',
        description:
          'Partitioned media listing (Seam S8): only returns media assets belonging to the actor tenant.',
        input: z.object({ targetTenantId: z.string().optional() }),
        run: async (input, ctx) => {
          const actor = resolveTenantActor(ctx.request)
          const tenantId = effectiveTenantId(actor, input.targetTenantId)
          const res = await queryDocuments({
            collection: 'tenantAsset',
            where: { tenantId },
            limit: 100,
          })
          return { items: res.items }
        },
      }),
    ],
    blockTypes: [],
    auth,
  })
}
