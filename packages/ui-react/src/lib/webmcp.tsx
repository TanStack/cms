/**
 * WebMCP: expose the CMS tools to an in-browser AI agent (e.g. Claude in
 * Chrome) via an in-page MCP server bridged over postMessage (MCP-B).
 *
 * Same operations as the HTTP MCP server and the in-app agent — here the tool
 * handlers run in the browser and call the /api/cms RPC. A browser agent that
 * speaks WebMCP can now list, read, and propose content changes on this page;
 * its writes land in the same review queue.
 *
 * The transport only accepts messages from this page's own origin (browser
 * extensions relay through the page). MCP libs are dynamically imported so
 * they never load during SSR.
 */
import { useEffect, useState } from 'react'
import { agentOpSchemas } from '@tanstack/cms-core'
import { useCan } from './auth'
import type { z } from 'zod'

async function callCms(op: string, input: unknown) {
  const res = await fetch('/api/cms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, input }),
  })
  const body = await res.json()
  return { ok: res.ok, body }
}

export function WebMcpBadge() {
  const canUseAgent = useCan('agent.use')
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!canUseAgent) {
      setCount(0)
      return
    }
    let cancelled = false
    let close = () => {}

    void (async () => {
      let mods
      try {
        mods = await Promise.all([
          import('@modelcontextprotocol/sdk/server/mcp.js'),
          import('@mcp-b/transports'),
        ])
      } catch {
        // Optional peers not installed: WebMCP stays off.
        return
      }
      const [{ McpServer }, { TabServerTransport }] = mods
      if (cancelled) return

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
            const { ok, body } = await callCms(op.name, args)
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

      const transport = new TabServerTransport({
        allowedOrigins: [window.location.origin],
      })
      await server.connect(transport)
      if (cancelled) {
        void server.close()
        return
      }
      close = () => void server.close()
      setCount(tools.length)
    })()

    return () => {
      cancelled = true
      close()
    }
  }, [canUseAgent])

  if (!canUseAgent || count === 0) return null
  return (
    <div
      title="This page exposes CMS tools over WebMCP (MCP-B). A browser agent can list, read, and propose content changes."
      className="fixed bottom-3 right-3 z-50 flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1.5 text-xs font-medium text-emerald-700 shadow-sm"
    >
      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
      WebMCP · {count} tools
    </div>
  )
}
