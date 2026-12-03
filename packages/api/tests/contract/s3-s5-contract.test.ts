import { afterEach, describe, expect, it } from 'vitest'
import { cmsMcp } from '../../src/mcp'
import {
  CMS_EXPORT_FORMAT,
  CMS_EXPORT_VERSION,
  approve,
  importContent,
  listAudit,
  listPending,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../../src/http'
import { invokeAnyOp } from '../../src/ops'
import { cleanup, cookieAuth, req, setupCms } from '../helpers'

afterEach(cleanup)

const handler = createCmsApiHandler({ mcp: cmsMcp })

function setupContractCms() {
  return setupCms({
    collections: [
      {
        name: 'article',
        label: 'Articles',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
          { name: 'views', label: 'Views', type: 'number' },
        ],
      },
    ],
    auth: cookieAuth,
  })
}

async function createRoleApiKey(name: string, role: string): Promise<string> {
  const res = (await invokeAnyOp(
    'createApiKey',
    { name, role },
    { request: req('/api/cms/v1/ops/createApiKey', { role: 'admin' }) },
  )) as { key: string }
  return res.key
}

async function callHttpOp(
  apiKey: string,
  opName: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const res = await handler(
    req(`/api/cms/v1/ops/${opName}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(input),
    }),
  )
  const body = (await res.json()) as {
    result?: unknown
    error?: { code: string; message: string }
  }
  if (!res.ok || body.error) {
    throw new Error(
      `HTTP op ${opName} failed (${res.status}): ${body.error?.code ?? 'ERR'} - ${body.error?.message ?? ''}`,
    )
  }
  return body.result
}

async function callMcpTool(
  apiKey: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{
  status: number
  isError: boolean
  payload: unknown
  rawText: string
}> {
  const res = await handler(
    req('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      }),
    }),
  )
  const rawText = await res.text()
  if (res.status !== 200) {
    return { status: res.status, isError: true, payload: rawText, rawText }
  }
  const dataLines = rawText
    .split('\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => l.slice('data: '.length))
  const jsonText =
    dataLines.length > 0 ? dataLines[dataLines.length - 1]! : rawText
  const rpc = JSON.parse(jsonText) as {
    result?: {
      isError?: boolean
      content?: Array<{ type: string; text: string }>
    }
    error?: unknown
  }
  if (rpc.error) {
    return { status: 400, isError: true, payload: rpc.error, rawText }
  }
  const textContent = rpc.result?.content?.[0]?.text ?? '{}'
  let parsed: unknown = textContent
  try {
    parsed = JSON.parse(textContent)
  } catch {
    /* keep raw text */
  }
  return {
    status: 200,
    isError: Boolean(rpc.result?.isError),
    payload: parsed,
    rawText,
  }
}

describe('Seam S3 — Every write passes Governance (four-way staging & attribution)', () => {
  it('stages the same write via in-process op, HTTP REST client, MCP tool, and bulk import with actor attribution and zero pre-approval visibility', async () => {
    setupContractCms()
    const editorKey = await createRoleApiKey('editor-agent', 'editor')

    // 1. Admin / in-process operation write
    await invokeAnyOp(
      'save_document',
      {
        collection: 'article',
        id: 'via-admin-op',
        create: true,
        doc: { title: 'Proposed Title', views: 10 },
      },
      {
        request: req('/api/cms/v1/ops/save_document', { role: 'editor' }),
        actor: 'admin-ui-editor',
      },
    )

    // 2. HTTP client write
    await callHttpOp(editorKey, 'save_document', {
      collection: 'article',
      id: 'via-http-client',
      create: true,
      doc: { title: 'Proposed Title', views: 10 },
    })

    // 3. MCP tool write
    const mcpWrite = await callMcpTool(editorKey, 'save_document', {
      collection: 'article',
      id: 'via-mcp-tool',
      create: true,
      doc: { title: 'Proposed Title', views: 10 },
    })
    expect(mcpWrite.status).toBe(200)
    expect(mcpWrite.isError).toBe(false)

    // 4. Bulk import staged write
    await importContent(
      {
        format: CMS_EXPORT_FORMAT,
        version: CMS_EXPORT_VERSION,
        exportedAt: new Date().toISOString(),
        documents: [
          {
            collection: 'article',
            id: 'via-bulk-import',
            doc: { title: 'Proposed Title', views: 10, published: true },
          },
        ],
      },
      { stage: true, actor: 'bulk-import-actor' },
    )

    // Verify all 4 writes are in the Governance review queue with distinct actors
    const pending = await listPending()
    expect(pending).toHaveLength(4)

    const byDocId = new Map(pending.map((p) => [p.docId, p]))
    expect(byDocId.get('via-admin-op')?.actor).toBe('admin-ui-editor')
    expect(byDocId.get('via-http-client')?.actor).toBe('api')
    expect(byDocId.get('via-mcp-tool')?.actor).toBe('mcp')
    expect(byDocId.get('via-bulk-import')?.actor).toBe('bulk-import-actor')

    for (const id of [
      'via-admin-op',
      'via-http-client',
      'via-mcp-tool',
      'via-bulk-import',
    ]) {
      const entry = byDocId.get(id)!
      expect(entry.type).toBe('create')
      expect(entry.after.title).toBe('Proposed Title')
      expect(entry.after.views).toBe(10)
      // None is visible to readers before approval
      expect(
        (
          await getAs(systemContext('test'), {
            collection: 'article',
            id,
            staged: false,
            populate: false,
          })
        )?.doc ?? null,
      ).toBeNull()
    }

    // Approve one change and verify it becomes visible and audited
    const approvedId = byDocId.get('via-mcp-tool')!.id
    await approve(approvedId, { approver: 'reviewer-1' })
    const committed =
      (
        await getAs(systemContext('test'), {
          collection: 'article',
          id: 'via-mcp-tool',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(committed?.title).toBe('Proposed Title')
    const audit = await listAudit()
    expect(
      audit.some(
        (a) => a.docId === 'via-mcp-tool' && a.decision === 'approved',
      ),
    ).toBe(true)
  })
})

type TransportName = 'in-process' | 'http-client' | 'mcp'

interface TransportDriver {
  listCollections: (role: 'editor' | 'viewer') => Promise<unknown>
  createArticle: (
    id: string,
    fields: Record<string, unknown>,
    role: 'editor' | 'viewer',
  ) => Promise<void>
}

function createTransportDriver(
  transport: TransportName,
  keys: { editor: string; viewer: string },
): TransportDriver {
  if (transport === 'in-process') {
    return {
      listCollections: (role) =>
        invokeAnyOp(
          'list_collections',
          {},
          { request: req('/api/cms/v1/ops/list_collections', { role }) },
        ),
      createArticle: async (id, fields, role) => {
        await invokeAnyOp(
          'save_document',
          { collection: 'article', id, create: true, doc: fields },
          {
            request: req('/api/cms/v1/ops/save_document', { role }),
            actor: 'in-process-test',
          },
        )
      },
    }
  }

  if (transport === 'http-client') {
    return {
      listCollections: (role) => callHttpOp(keys[role], 'list_collections', {}),
      createArticle: async (id, fields, role) => {
        await callHttpOp(keys[role], 'save_document', {
          collection: 'article',
          id,
          create: true,
          doc: fields,
        })
      },
    }
  }

  return {
    listCollections: async (role) => {
      const res = await callMcpTool(keys[role], 'list_collections', {})
      if (res.status !== 200 || res.isError) {
        throw new Error(`MCP error (${res.status})`)
      }
      return res.payload
    },
    createArticle: async (id, fields, role) => {
      const res = await callMcpTool(keys[role], 'save_document', {
        collection: 'article',
        id,
        create: true,
        doc: fields,
      })
      if (res.status !== 200 || res.isError) {
        throw new Error(
          `MCP save_document failed (${res.status}): ${res.rawText}`,
        )
      }
    },
  }
}

describe.each<TransportName>(['in-process', 'http-client', 'mcp'])(
  'Seam S5 — One headless contract across transport: %s',
  (transport) => {
    it('lists collections and stages valid writes into Governance identically', async () => {
      setupContractCms()
      const keys = {
        editor: await createRoleApiKey('ed', 'editor'),
        viewer: await createRoleApiKey('vw', 'viewer'),
      }
      const driver = createTransportDriver(transport, keys)

      const cols = (await driver.listCollections('editor')) as Array<{
        name: string
      }>
      expect(cols.some((c) => c.name === 'article')).toBe(true)

      await driver.createArticle(
        `doc-${transport}`,
        { title: `Hello from ${transport}`, views: 42 },
        'editor',
      )

      const pending = await listPending()
      expect(pending).toHaveLength(1)
      expect(pending[0]?.docId).toBe(`doc-${transport}`)
      expect(pending[0]?.after.title).toBe(`Hello from ${transport}`)
      expect(
        (
          await getAs(systemContext('test'), {
            collection: 'article',
            id: `doc-${transport}`,
            staged: false,
            populate: false,
          })
        )?.doc ?? null,
      ).toBeNull()
    })

    it('rejects validation errors (wrong field type) and stages nothing', async () => {
      setupContractCms()
      const keys = {
        editor: await createRoleApiKey('ed', 'editor'),
        viewer: await createRoleApiKey('vw', 'viewer'),
      }
      const driver = createTransportDriver(transport, keys)

      await expect(
        driver.createArticle(
          'invalid-doc',
          { title: 'Bad views type', views: 'not-a-number' },
          'editor',
        ),
      ).rejects.toThrow()

      expect(await listPending()).toHaveLength(0)
    })

    it('enforces permission denials when a viewer attempts a write', async () => {
      setupContractCms()
      const keys = {
        editor: await createRoleApiKey('ed', 'editor'),
        viewer: await createRoleApiKey('vw', 'viewer'),
      }
      const driver = createTransportDriver(transport, keys)

      await expect(
        driver.createArticle('denied-doc', { title: 'No rights' }, 'viewer'),
      ).rejects.toThrow()

      expect(await listPending()).toHaveLength(0)
    })
  },
)
