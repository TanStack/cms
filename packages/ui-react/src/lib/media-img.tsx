/**
 * Renders a stored media URL. In production this is a plain, SSR-friendly
 * `<img>` with a responsive `srcSet` for `/api/media/<id>` URLs (the media
 * handler resizes + re-encodes on the fly when `sharp` is installed).
 *
 * Under the Vite dev server, image-mode requests to API routes get
 * mishandled, so dev fetches the bytes and shows a blob URL instead.
 */
import { useEffect, useState } from 'react'

const SRCSET_WIDTHS = [384, 640, 828, 1200, 1920]

function isCmsMedia(src: string): boolean {
  return src.startsWith('/api/media/')
}

function withParams(src: string, params: Record<string, string | number>) {
  const qs = new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v)]),
  )
  return `${src}${src.includes('?') ? '&' : '?'}${qs}`
}

export function mediaSrcSet(src: string, maxWidth = 1920): string | undefined {
  if (!isCmsMedia(src)) return undefined
  return SRCSET_WIDTHS.filter((w) => w <= maxWidth)
    .map((w) => `${withParams(src, { w, format: 'auto' })} ${w}w`)
    .join(', ')
}

export function MediaImg({
  src,
  className,
  alt = '',
  style,
  width,
  sizes,
  priority = false,
}: {
  src: string
  className?: string
  alt?: string
  style?: React.CSSProperties
  /** Display width hint in CSS px; caps the generated `srcSet`. */
  width?: number
  /** `sizes` attribute for the responsive `srcSet`. */
  sizes?: string
  /** Above-the-fold image: eager loading, high fetch priority. */
  priority?: boolean
}) {
  if (!import.meta.env.DEV) {
    if (!src) return <div className={className} style={style} />
    const srcSet = mediaSrcSet(src, width ? width * 2 : undefined)
    return (
      <img
        src={src}
        srcSet={srcSet}
        sizes={srcSet ? (sizes ?? (width ? `${width}px` : '100vw')) : undefined}
        className={className}
        alt={alt}
        style={style}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : undefined}
      />
    )
  }
  return (
    <DevMediaImg
      src={width && isCmsMedia(src) ? withParams(src, { w: width * 2 }) : src}
      className={className}
      alt={alt}
      style={style}
    />
  )
}

function DevMediaImg({
  src,
  className,
  alt,
  style,
}: {
  src: string
  className?: string
  alt: string
  style?: React.CSSProperties
}) {
  const [objUrl, setObjUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!src) {
      setObjUrl(null)
      return
    }
    let revoked = false
    let created: string | null = null
    fetch(src)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('load failed'))))
      .then((blob) => {
        if (revoked) return
        created = URL.createObjectURL(blob)
        setObjUrl(created)
      })
      .catch(() => setObjUrl(null))
    return () => {
      revoked = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [src])

  if (!objUrl) return <div className={className} style={style} />
  return <img src={objUrl} className={className} alt={alt} style={style} />
}
