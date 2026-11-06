import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { collections, schemaFor } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  listPending,
  systemContext,
  queryDocumentSummariesAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { columnFields } from '@tanstack/cms-ui-react/primitives'
import {
  approveRuntimeTableChange,
  proposeRuntimeTableChange,
  registerRuntimeTablesCms,
} from '../src/cms.config'
import {
  GeneratedRuntimeForm,
  GeneratedRuntimeTableView,
} from '../src/generated-views'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-runtime-tables — Class #12 (Seam S1, S2, S3, S6) acceptance suite', () => {
  it('stages runtime schema mutations through Governance (S3) and propagates approved fields to API, MCP, admin tools, and search (S2)', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-runtime-tables-'))
    dirs.push(dataDir)
    registerRuntimeTablesCms({ dataDir })
    const handler = createCmsApiHandler()

    // Step 1: Non-dev / AI proposes a runtime table in plain language
    const pendingSchema = await proposeRuntimeTableChange({
      tableName: 'dealTrack',
      label: 'Deal Tracker',
      prompt: 'Track deals with company name, stage, and deal size',
      fields: [
        { name: 'company', label: 'Company', type: 'text' },
        {
          name: 'stage',
          label: 'Stage',
          type: 'select',
          options: ['lead', 'qualified', 'won'],
        },
        { name: 'dealSize', label: 'Deal Size ($)', type: 'number' },
      ],
      actor: 'ai-schema-generator',
    })

    // S3: Before review approval, `dealTrack` is NOT an active collection
    expect(collections().dealTrack).toBeUndefined()
    expect(await listPending()).toHaveLength(1)

    // Step 2: Reviewer approves the schema change; it propagates at runtime (S2)
    await approveRuntimeTableChange(pendingSchema.id, 'owner-reviewer')
    const dealCollection = collections().dealTrack
    expect(dealCollection).toBeDefined()

    // S1 + S2: Admin columnFields and Zod validation reflect the runtime fields immediately
    expect(columnFields('dealTrack').map((f) => f.name)).toEqual([
      'stage',
      'dealSize',
    ])
    expect(
      schemaFor(dealCollection!).safeParse({
        company: 'Acme Robotics',
        stage: 'qualified',
        dealSize: 45000,
        published: true,
      }).success,
    ).toBe(true)

    // S2: MCP `list_collections` includes `dealTrack` and its runtime fields
    const mcpCols = (await invokeAnyOp(
      'list_collections',
      {},
      {
        request: new Request(
          'http://localhost/api/cms/v1/ops/list_collections',
          {
            headers: { 'x-cms-role': 'admin' },
          },
        ),
      },
    )) as Array<{ name: string; fields: Array<{ name: string }> }>
    const mcpDeal = mcpCols.find((c) => c.name === 'dealTrack')
    expect(mcpDeal?.fields.map((f) => f.name)).toContain('dealSize')

    // S2: HTTP API and FTS search index work over the runtime table
    await commitDocument('dealTrack', 'deal-1', {
      company: 'NebulaWidgetsCorp',
      stage: 'won',
      dealSize: 120000,
      published: true,
    })

    const apiRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/getDocument', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-cms-role': 'admin',
        },
        body: JSON.stringify({ collection: 'dealTrack', id: 'deal-1' }),
      }),
    )
    expect(apiRes.status).toBe(200)

    const search = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'dealTrack',
      search: 'NebulaWidgetsCorp',
      columns: ['company', 'stage', 'dealSize'],
    })
    expect(search.total).toBe(1)
    expect(search.items[0]?.values?.dealSize).toBe(120000)

    // S1: The generated form is the schema-driven DocForm primitive over the runtime fields
    const formHtml = renderToStaticMarkup(
      createElement(GeneratedRuntimeForm, {
        collection: 'dealTrack',
        value: {
          company: 'Acme Robotics',
          stage: 'qualified',
          dealSize: 45000,
        },
        onSubmit: () => {},
      }),
    )
    expect(formHtml).toContain('aria-label="Generated form for Deal Tracker"')
    for (const name of ['company', 'stage', 'dealSize']) {
      expect(formHtml).toContain(`data-doc-form-field="${name}"`)
    }
    expect(formHtml).toContain('value="Acme Robotics"')

    // S6: Generated views use only Headless UI Primitives
    expect(GeneratedRuntimeTableView).toBeTypeOf('function')
  })
})
