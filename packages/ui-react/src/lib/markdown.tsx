/**
 * Shared Markdown renderer used by the admin editor preview, on-page editing,
 * and the public content rendering, so all three render embedded media the
 * same way.
 *
 * Content stays pure Markdown: media is always `![alt](url)`. An image whose
 * URL points at a video (`.mp4`, `.mov`, `.webm`, `.ogv`) is rendered as a
 * `<video controls>` element instead of an `<img>` — no raw HTML, so the
 * renderer keeps `react-markdown`'s default sanitization.
 */
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MediaImg, isCmsMediaUrl } from './media-img'
import type { Components } from 'react-markdown'

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv)(?:[?#].*)?$/i

/** True when a Markdown image URL points at an embeddable video file. */
export function isVideoUrl(src?: string | null): src is string {
  return typeof src === 'string' && VIDEO_EXT.test(src)
}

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

/**
 * Render a Markdown string with GFM support and media-aware images/videos.
 * Drop-in replacement for `<ReactMarkdown remarkPlugins={[remarkGfm]}>`.
 */
export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {children}
    </ReactMarkdown>
  )
}
