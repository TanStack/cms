/**
 * WebMCP server & Svelte `use:webMcpBadge` action (`@tanstack/cms-ui-dom`).
 *
 * Exposes CMS tools to an in-browser AI agent over MCP-B `TabServerTransport`
 * and renders the live status pill when the active session has `agent.use`.
 *
 * The framework-agnostic `startWebMcpServer` is provided by `@tanstack/cms-core`
 * and re-exported here for backwards compatibility.
 */
import { startWebMcpServer } from '@tanstack/cms-core/webmcp'
import type { WebMcpServerHandle } from '@tanstack/cms-core/webmcp'
import type { CmsAuthStore } from '@tanstack/cms-core'
import { getCmsAuthContext } from './auth'

// Re-export so `packages/ui-dom/src/index.ts` exports are unchanged.
export { startWebMcpServer } from '@tanstack/cms-core/webmcp'
export type { WebMcpServerHandle } from '@tanstack/cms-core/webmcp'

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
