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
import { startWebMcpServer } from '@tanstack/cms-core/webmcp'
import { useCan } from './auth'

export function WebMcpBadge() {
  const canUseAgent = useCan('agent.use')
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!canUseAgent) {
      setCount(0)
      return
    }
    let cancelled = false
    let closeHandle: (() => void) | undefined

    void (async () => {
      try {
        const handle = await startWebMcpServer()
        if (cancelled) {
          void handle.close()
          return
        }
        closeHandle = () => void handle.close()
        setCount(handle.toolCount)
      } catch {
        // Optional peers not installed or server failed: WebMCP stays off.
      }
    })()

    return () => {
      cancelled = true
      closeHandle?.()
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
