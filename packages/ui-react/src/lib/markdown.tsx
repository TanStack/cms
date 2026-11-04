import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { isVideoUrl, renderMarkdownToHtml } from '@tanstack/cms-core'

/** A markdown renderer: turns a markdown string into React nodes. */
export type CmsMarkdownRender = (markdown: string) => ReactNode

/** Re-exported from core so existing `isVideoUrl` importers keep working. */
export { isVideoUrl }

const CmsMarkdownContext = createContext<CmsMarkdownRender | null>(null)

/**
 * Inject a custom markdown renderer (e.g. the react-markdown renderer from
 * `@tanstack/cms-ui-react/markdown-react`). Without a provider, `<Markdown>`
 * renders core's framework-agnostic grammar via `dangerouslySetInnerHTML`.
 */
export function CmsMarkdownProvider({
  render,
  children,
}: {
  render: CmsMarkdownRender
  children: ReactNode
}) {
  return (
    <CmsMarkdownContext.Provider value={render}>
      {children}
    </CmsMarkdownContext.Provider>
  )
}

/**
 * Render a markdown string. Default: core's safe GFM-subset grammar (media-aware
 * images/videos) via `dangerouslySetInnerHTML`. Provide a richer renderer with
 * `<CmsMarkdownProvider render={...}>` (see `@tanstack/cms-ui-react/markdown-react`).
 */
export function Markdown({ children }: { children: string }) {
  const injected = useContext(CmsMarkdownContext)
  if (injected) return <>{injected(children)}</>
  return (
    <div
      className="cms-md"
      dangerouslySetInnerHTML={{ __html: renderMarkdownToHtml(children) }}
    />
  )
}
