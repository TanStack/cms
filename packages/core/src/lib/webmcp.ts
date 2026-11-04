/**
 * Framework-agnostic WebMCP server startup for `@tanstack/cms-core`.
 *
 * Exposes CMS tools to an in-browser AI agent (e.g. Claude in Chrome) via an
 * in-page MCP server bridged over postMessage (MCP-B). The transport only
 * accepts messages from this page's own origin. MCP libs are dynamically
 * imported so they never load during SSR.
 *
 * Re-exported by `@tanstack/cms-ui-react` and `@tanstack/cms-ui-svelte`.
 */
import { agentOpSchemas } from '../ops'
import type { z } from 'zod'

async function callCms(op: string, input: unknown, endpoint = '/api/cms') {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, input }),
  })
  const body = await res.json()
  return { ok: res.ok, body }
}

export interface WebMcpServerHandle {
  toolCount: number
  close: () => Promise<void>
}

/**
 * Programmatically start the in-page WebMCP server bridged to `/api/cms`.
 */
export async function startWebMcpServer(options?: {
  endpoint?: string
  origin?: string
}): Promise<WebMcpServerHandle> {
  let mods
  try {
    mods = await Promise.all([
      import('@modelcontextprotocol/sdk/server/mcp.js'),
      import('@mcp-b/transports'),
    ])
  } catch {
    throw new Error(
      'WebMCP needs the optional peers @modelcontextprotocol/sdk and @mcp-b/transports. Install them to enable it.',
    )
  }
  const [{ McpServer }, { TabServerTransport }] = mods

  const server = new McpServer(
    { name: 'tanstack-cms-web', version: '0.1.0' },
    { instructions: 'Tools to manage CMS content on this page.' },
  )

  const tools = agentOpSchemas()
  for (const op of tools) {
    const shape = (op.inputSchema as z.ZodObject).shape ?? {}
    server.registerTool(
      op.name,
      { description: op.description, inputSchema: shape },
      async (args: unknown) => {
        const { ok, body } = await callCms(op.name, args, options?.endpoint)
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(ok ? body.result : body.error),
            },
          ],
          isError: !ok,
        }
      },
    )
  }

  const origin =
    options?.origin ??
    (typeof window !== 'undefined'
      ? window.location.origin
      : 'http://localhost')
  const transport = new TabServerTransport({
    allowedOrigins: [origin],
  })
  await server.connect(transport)

  return {
    toolCount: tools.length,
    close: async () => {
      await server.close()
    },
  }
}
