import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  approve,
  closeStore,
  commitDocument,
  listAudit,
  listPending,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { cmsMcp } from '@tanstack/cms-api/mcp'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { TEAM_OPS_ROUTES_CONFIG, registerTeamOpsCms } from '../src/cms.config'
import { definition } from '../src/cms.definition'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-team-ops — Class #11 (Seam S1, S3, S4, S6) acceptance suite', () => {
  it('enforces zero public surface, field-level RBAC redaction/write protection, approval chain, and audit trail', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-team-ops-'))
    dirs.push(dataDir)
    registerTeamOpsCms({ dataDir })
    const handler = createCmsApiHandler({ mcp: cmsMcp })

    const mounted = createRoutes(definition, TEAM_OPS_ROUTES_CONFIG).children
    expect(mounted?.map((r) => (r.type === 'route' ? r.path : r.type))).toEqual(
      [
        '/content',
        '/edit/$collection/$id',
        '/review',
        '/api/cms',
        '/api/cms/v1/$',
        '/api/mcp',
        '/api/media',
        '/api/media/$name',
      ],
    )

    // Seed a job order with sensitive `unitCostCents`
    await commitDocument('jobOrder', 'job-101', {
      jobCode: 'JOB-101',
      status: 'queued',
      technicianNotes: 'Initial intake',
      unitCostCents: 240000,
      managerSignOff: true,
      published: true,
    })

    // 1. Anonymous caller is denied (zero public surface)
    const anonRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/listDocumentSummaries', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-team-role': 'anonymous',
        },
        body: JSON.stringify({
          collection: 'jobOrder',
          columns: ['jobCode', 'status', 'unitCostCents'],
          status: 'all',
        }),
      }),
    )
    expect(anonRes.status).toBe(401)

    // 2. S4 Field-level RBAC: Technician reads jobOrder but `unitCostCents` is redacted
    const techListRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/listDocumentSummaries', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-team-role': 'technician',
        },
        body: JSON.stringify({
          collection: 'jobOrder',
          columns: ['jobCode', 'status', 'unitCostCents'],
          status: 'all',
        }),
      }),
    )
    expect(techListRes.status).toBe(200)
    const techBody = (await techListRes.json()) as {
      result: { items: Array<{ values: Record<string, unknown> }> }
    }
    expect(techBody.result.items[0]?.values.status).toBe('queued')
    expect(techBody.result.items[0]?.values.unitCostCents).toBeUndefined()

    // 3. S3 Approval chain: Technician save stages into `/review` (author role lacks `content.publish`)
    const techSaveRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/save', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-team-role': 'technician',
        },
        body: JSON.stringify({
          collection: 'jobOrder',
          id: 'job-101',
          doc: {
            jobCode: 'JOB-101',
            status: 'completed',
            technicianNotes: 'Replaced compressor valve',
          },
          publish: true,
        }),
      }),
    )
    expect(techSaveRes.status).toBe(200)
    const pending = await listPending()
    expect(pending).toHaveLength(1)

    // 4. Ops manager approves the staged change; immutable audit trail records the decision
    await approve(pending[0]!.id)
    const audit = await listAudit()
    expect(
      audit.some((a) => a.docId === 'job-101' && a.decision === 'approved'),
    ).toBe(true)

    // Ops manager can read `unitCostCents`
    const mgrListRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/listDocumentSummaries', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-team-role': 'ops-manager',
        },
        body: JSON.stringify({
          collection: 'jobOrder',
          columns: ['jobCode', 'status', 'unitCostCents'],
          status: 'all',
        }),
      }),
    )
    const mgrBody = (await mgrListRes.json()) as {
      result: { items: Array<{ values: Record<string, unknown> }> }
    }
    expect(mgrBody.result.items[0]?.values.unitCostCents).toBe(240000)
  })
})
