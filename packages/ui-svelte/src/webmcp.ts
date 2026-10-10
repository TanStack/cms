/**
 * WebMCP server & Svelte `use:webMcpBadge` action (`@tanstack/cms-ui-svelte`).
 *
 * Exposes CMS tools to an in-browser AI agent over MCP-B `TabServerTransport`
 * and renders the live status pill when the active session has `agent.use`.
 */
import { agentOpSchemas } from '@tanstack/cms-core'
import type { CmsAuthStore } from '@tanstack/cms-core'
import type { z } from 'zod'
import { getCmsAuthContext } from './auth'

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

export interface WebMcpBadgeOptions {
  store?: CmsAuthStore
  endpoint?: string
}

/**
 * Svelte action (`<div use:webMcpBadge />`) that starts the WebMCP server
 * when the current user has `'agent.use'` permission and renders the badge.
 */
export function webMcpBadge(
  node: HTMLElement,
  options: WebMcpBadgeOptions = {},
): {
  destroy: () => void
} {
  const store = options.store ?? getCmsAuthContext()
  let activeHandle: WebMcpServerHandle | null = null
  let cancelled = false

  const renderBadge = (count: number) => {
    if (count <= 0) {
      node.innerHTML = ''
      node.style.display = 'none'
      return
    }
    node.style.display = ''
    node.innerHTML = `<div title="This page exposes CMS tools over WebMCP (MCP-B). A browser agent can list, read, and propose content changes." class="fixed bottom-3 right-3 z-50 flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1.5 text-xs font-medium text-emerald-700 shadow-sm"><span class="h-2 w-2 animate-pulse rounded-full bg-emerald-500"></span>WebMCP · ${count} tools</div>`
  }

  const unsub = store.subscribe(() => {
    const canUse = store.can('agent.use')
    if (!canUse) {
      renderBadge(0)
      if (activeHandle) {
        void activeHandle.close()
        activeHandle = null
      }
      return
    }
    if (!activeHandle) {
      void startWebMcpServer({ endpoint: options.endpoint })
        .then((handle) => {
          if (cancelled || !store.can('agent.use')) {
            void handle.close()
            return
          }
          activeHandle = handle
          renderBadge(handle.toolCount)
        })
        .catch(() => {
          renderBadge(0)
        })
    }
  })

  return {
    destroy() {
      cancelled = true
      unsub()
      if (activeHandle) {
        void activeHandle.close()
        activeHandle = null
      }
    },
  }
}
