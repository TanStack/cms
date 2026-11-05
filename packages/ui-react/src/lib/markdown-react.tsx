import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isVideoUrl } from '@tanstack/cms-core'
import { MediaImg, isCmsMediaUrl } from './media-img'
import type { Components } from 'react-markdown'
import type { CmsMarkdownRender } from './markdown'
import { CmsMarkdownProvider } from './markdown'
import type { ReactNode } from 'react'

const components: Components = {
  img({ src, alt, node: _node, ...rest }) {
    const url = typeof src === 'string' ? src : ''
    if (isVideoUrl(url)) {
      return (
        <video
          src={url}
          controls
          playsInline
          preload="metadata"
          aria-label={alt || undefined}
          className="cms-md-video max-w-full rounded-md"
        />
      )
    }
    if (isCmsMediaUrl(url)) return <MediaImg src={url} alt={alt ?? ''} />
    return <img src={url} alt={alt ?? ''} {...rest} />
  },
}

/** Rich markdown renderer backed by react-markdown + remark-gfm. Pass to
 * `<CmsMarkdownProvider render={reactMarkdownRender}>`. Requires the optional
 * `react-markdown` and `remark-gfm` peers. */
export const reactMarkdownRender: CmsMarkdownRender = (markdown) => (
  <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
    {markdown}
  </ReactMarkdown>
)

/** Convenience provider pre-wired with the react-markdown renderer. */
export function ReactMarkdownProvider({ children }: { children: ReactNode }) {
  return (
    <CmsMarkdownProvider render={reactMarkdownRender}>
      {children}
    </CmsMarkdownProvider>
  )
}
