import { afterEach, describe, expect, it } from 'vitest'
import { listPending } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../../src/http'
import { invokeAnyOp } from '../../src/ops'
import { cleanup, setupCms } from '../helpers'
import type { CmsConfig } from '@tanstack/cms-core'

afterEach(cleanup)

type ActorKind =
  | 'staff:admin'
  | 'staff:editor'
  | 'member'
  | 'customer'
  | 'agent:enricher'

/**
 * Models Seam S4 actor separation:
 * - `member` and `customer` tokens authenticate site users, NOT CMS staff.
 *   They resolve to `null` for CMS staff auth so the canned admin fails closed.
 * - `agent:enricher` has `content.read` + `content.write` + `agent.use`, but
 *   NEVER `review.decide` or `settings.manage`.
 */
const actorAuth: NonNullable<CmsConfig['auth']> = {
  getUser: ({ request }) => {
    const actor = request.headers.get('x-actor-token') as ActorKind | null
    if (!actor) return null
    if (actor === 'staff:admin') {
      return { id: 'staff-1', name: 'Admin Staff', role: 'admin' }
    }
    if (actor === 'staff:editor') {
      return { id: 'staff-2', name: 'Editor Staff', role: 'editor' }
    }
    if (actor === 'agent:enricher') {
      return {
        id: 'agent-enricher',
        name: 'Enricher Agent',
        role: 'agent-actor',
      }
    }
    // `member` and `customer` are site actors, never CMS staff sessions
    return null
  },
}

function setupActorMatrixCms() {
  setupCms({
    roles: {
      'agent-actor': ['content.read', 'content.write', 'agent.use'],
    },
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
        ],
      },
    ],
    auth: actorAuth,
  })
}

const handler = createCmsApiHandler()

function actorReq(path: string, actor: ActorKind, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-actor-token': actor,
    },
    body: JSON.stringify(body),
  })
}

describe('Seam S4 — Actor × Surface allow/deny matrix', () => {
  it('fails closed on canned-admin operations for member and customer tokens while allowing staff', async () => {
    setupActorMatrixCms()

    for (const nonStaffActor of ['member', 'customer'] as const) {
      const adminListRes = await handler(
        actorReq('/api/cms/v1/ops/listDocumentSummaries', nonStaffActor, {
          collection: 'post',
          status: 'all',
        }),
      )
      expect(adminListRes.status).toBe(401)

      const adminSaveRes = await handler(
        actorReq('/api/cms/v1/ops/save', nonStaffActor, {
          collection: 'post',
          id: 'p1',
          doc: { title: 'Hacked' },
          publish: true,
        }),
      )
      expect(adminSaveRes.status).toBe(401)

      const reviewRes = await handler(
        actorReq('/api/cms/v1/ops/reviewSnapshot', nonStaffActor, {}),
      )
      expect(reviewRes.status).toBe(401)
    }

    // Staff editor succeeds on admin list
    const staffListRes = await handler(
      actorReq('/api/cms/v1/ops/listDocumentSummaries', 'staff:editor', {
        collection: 'post',
        status: 'all',
      }),
    )
    expect(staffListRes.status).toBe(200)
  })

  it('allows named agent actor to stage writes with attribution, but denies review approval and settings management', async () => {
    setupActorMatrixCms()

    // Agent can stage a write via proposeEdit / save_document
    await invokeAnyOp(
      'save_document',
      {
        collection: 'post',
        id: 'agent-post',
        create: true,
        doc: { title: 'Agent Draft' },
      },
      {
        request: actorReq(
          '/api/cms/v1/ops/save_document',
          'agent:enricher',
          {},
        ),
        actor: 'agent:enricher',
      },
    )

    const pending = await listPending()
    expect(pending).toHaveLength(1)
    expect(pending[0]?.actor).toBe('agent:enricher')

    // Agent cannot approve its own staged write (`review.decide` denied)
    const approveRes = await handler(
      actorReq('/api/cms/v1/ops/approveChange', 'agent:enricher', {
        id: pending[0]!.id,
      }),
    )
    expect(approveRes.status).toBe(403)

    // Agent cannot manage settings/API keys (`settings.manage` denied)
    const keysRes = await handler(
      actorReq('/api/cms/v1/ops/listApiKeys', 'agent:enricher', {}),
    )
    expect(keysRes.status).toBe(403)

    // Staff admin can approve the agent's staged change
    const staffApproveRes = await handler(
      actorReq('/api/cms/v1/ops/approveChange', 'staff:admin', {
        id: pending[0]!.id,
      }),
    )
    expect(staffApproveRes.status).toBe(200)
  })
})
