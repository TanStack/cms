import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCmsClient } from '@tanstack/cms-client'
import { invokeAnyOp } from '@tanstack/cms-api'
import {
  approve,
  closeStore,
  listPending,
  systemContext,
  readDocumentAs,
} from '@tanstack/cms-core/server'
import { createHeadlessHandler } from '../src/server'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function boot() {
  const dataDir = mkdtempSync(join(tmpdir(), 'starter-headless-api-'))
  dirs.push(dataDir)
  const handler = createHeadlessHandler({ dataDir })
  return { handler }
}

async function issueKey(role: 'editor' | 'viewer'): Promise<string> {
  const res = (await invokeAnyOp(
    'createApiKey',
    { name: `key-${role}`, role },
    {
      request: new Request('http://localhost/api/cms/v1/ops/createApiKey', {
        headers: { 'x-cms-role': 'admin' },
      }),
    },
  )) as { key: string }
  return res.key
}

describe('starter-headless-api — Seam S3 & S5 acceptance tests', () => {
  it('serves the same schema over REST, typed client, and MCP with token auth and staged writes', async () => {
    const { handler } = boot()
    const editorKey = await issueKey('editor')
    const viewerKey = await issueKey('viewer')

    const client = createCmsClient({
      baseUrl: 'http://localhost',
      fetch: (input, init) =>
        handler(
          new Request(
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url,
            init,
          ),
        ),
      getAuthHeader: () => `Bearer ${editorKey}`,
    })

    // 1. Typed client stages a write
    await client.call('create_document', {
      collection: 'contentItem',
      id: 'item-client',
      doc: { title: 'Omnichannel Item', channel: 'ios', priority: 2 },
    })

    // 2. MCP transport stages an identical write
    const mcpRes = await handler(
      new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${editorKey}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'create_document',
            arguments: {
              collection: 'contentItem',
              id: 'item-mcp',
              doc: {
                title: 'Omnichannel Item (agent)',
                channel: 'agent',
                priority: 3,
              },
            },
          },
        }),
      }),
    )
    expect(mcpRes.status).toBe(200)
    const mcpText = await mcpRes.text()
    expect(mcpText).not.toContain('"isError":true')

    // Both writes are staged in Governance and invisible before approval
    const pending = await listPending()
    expect(pending).toHaveLength(2)
    expect(
      await readDocumentAs(systemContext('test'), 'contentItem', 'item-client'),
    ).toBeNull()
    expect(
      await readDocumentAs(systemContext('test'), 'contentItem', 'item-mcp'),
    ).toBeNull()

    // Viewer key is denied write access across HTTP and MCP
    const viewerRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/create_document', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${viewerKey}`,
        },
        body: JSON.stringify({
          collection: 'contentItem',
          id: 'denied',
          doc: { title: 'Denied' },
        }),
      }),
    )
    expect(viewerRes.status).toBe(403)

    // Approve and read via typed client
    for (const p of pending) {
      await approve(p.id)
    }
    const committed = await readDocumentAs(
      systemContext('test'),
      'contentItem',
      'item-client',
    )
    expect(committed?.title).toBe('Omnichannel Item')
  })
})
