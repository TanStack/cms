import { afterEach, describe, expect, it, vi } from 'vitest'
import { cmsMcp } from '../src/mcp'
import { cleanup, req, setupCms } from './helpers'

vi.mock('@tanstack/ai', () => {
  throw new Error("Cannot find package '@tanstack/ai' imported from test")
})
vi.mock('@tanstack/ai-mcp/server', () => {
  throw new Error("Cannot find package '@tanstack/ai-mcp' imported from test")
})
// `@tanstack/cms-core/ai`'s real `aiRuntime()` statically imports `@tanstack/ai`
// (mocked absent above). The test harness injects a runtime, so stub the entry
// with a trivial one — the assertions below exercise the actual AI op / MCP
// paths, which still resolve `@tanstack/ai` / `@tanstack/ai-mcp` at call time.
vi.mock('@tanstack/cms-core/ai', () => ({
  aiRuntime: () => ({
    toolDefinition: (_def: unknown) => ({ server: () => ({}) }),
  }),
}))

afterEach(cleanup)

describe('without the optional AI peers', () => {
  it('loads the API and serves non-AI operations', async () => {
    const { createCmsApiHandler } = await import('../src/index')
    setupCms()
    const handler = createCmsApiHandler({ mcp: cmsMcp })
    const res = await handler(
      req(
        '/api/cms/v1/ops/list?input=' +
          encodeURIComponent(JSON.stringify({ collection: 'post' })),
      ),
    )
    expect(res.status).toBe(200)
  })

  it('reports AI operations as NOT_CONFIGURED, naming the package', async () => {
    const { createCmsApiHandler } = await import('../src/index')
    setupCms({ ai: { textAdapter: () => ({}) as never } })
    const res = await createCmsApiHandler({ mcp: cmsMcp })(
      req('/api/cms/v1/ops/editFieldWithAi', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fieldName: 'title',
          fieldLabel: 'Title',
          fieldType: 'text',
          currentValue: 'x',
          instruction: 'shorter',
        }),
      }),
    )
    const body = (await res.json()) as {
      error?: { code?: string; message?: string }
    }
    expect(body.error?.code).toBe('NOT_CONFIGURED')
    expect(body.error?.message).toContain('npm install @tanstack/ai')
  })

  it('answers /api/mcp with NOT_CONFIGURED instead of crashing', async () => {
    const { createCmsApiHandler } = await import('../src/index')
    setupCms()
    const res = await createCmsApiHandler({ mcp: cmsMcp })(
      req('/api/mcp', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    )
    const body = (await res.json()) as {
      error?: { code?: string; message?: string }
    }
    expect(body.error?.code).toBe('NOT_CONFIGURED')
    expect(body.error?.message).toContain('@tanstack/ai-mcp')
  })
})
