/**
 * Renders a stored media URL by fetching it as a blob and showing an object
 * URL. Direct `<img src="/api/media/...">` is flaky under the Vite dev server
 * (image-mode requests to API routes get mishandled), but a cors fetch of the
 * same URL returns the bytes fine — so we fetch and wrap it in a blob URL.
 * Works identically in production.
 */
import { useEffect, useState } from 'react'

export function MediaImg({
  src,
  className,
  alt = '',
  style,
}: {
  src: string
  className?: string
  alt?: string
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
