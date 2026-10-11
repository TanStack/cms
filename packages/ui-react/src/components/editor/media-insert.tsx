/**
 * Inline "Insert media" panel for the Markdown editor: upload a new image or
 * video, or pick one from the media library. Selecting an item hands the
 * caller a ready-to-embed Markdown snippet.
 */
import { useEffect, useRef, useState } from 'react'
import { listUploadedMedia, uploadMedia } from '@tanstack/cms-api/start'
import { MediaImg } from '../../lib/media-img'
import { adminT } from '../../lib/i18n'
import type { MediaItem } from '@tanstack/cms-api'

function isVideoItem(item: MediaItem): boolean {
  return item.mime.startsWith('video/')
}

/** Markdown snippet for embedding a media item. Videos keep their extension so
 * the renderer can tell them apart; images stay extension-less. */
function mediaMarkdown(item: MediaItem): string {
  const alt = (item.alt || item.filename || '').replace(/[[\]]/g, '')
  const url = isVideoItem(item) ? `${item.url}.${item.ext}` : item.url
  return `![${alt}](${url})`
}

export function MediaInsert({
  onInsert,
  onClose,
}: {
  onInsert: (markdown: string) => void
  onClose: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<Array<MediaItem>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function refresh() {
    setBusy(true)
    try {
      const { items: list } = await listUploadedMedia({ data: { limit: 120 } })
      setItems(list)
    } catch {
      setItems([])
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  async function onUpload(file: File) {
    setBusy(true)
    setError(null)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      const { item } = await uploadMedia({
        data: { dataUrl, filename: file.name },
      })
      onInsert(mediaMarkdown(item))
    } catch (e) {
      setError(e instanceof Error ? e.message : adminT('media.uploadFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-b border-indigo-100 bg-indigo-50/70 px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-indigo-900">
          {adminT('markdown.mediaPanelTitle')}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40"
          >
            {adminT(busy ? 'media.uploading' : 'markdown.mediaUpload')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
          >
            {adminT('markdown.mediaClose')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            data-testid="markdown-media-file"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void onUpload(file)
              e.target.value = ''
            }}
          />
        </div>
      </div>

      {error && <p className="mb-2 text-xs text-red-600">{error}</p>}

      {items.length === 0 ? (
        <p className="text-xs text-neutral-500">
          {busy ? adminT('media.loading') : adminT('media.empty')}
        </p>
      ) : (
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onInsert(mediaMarkdown(item))}
              className="group relative block aspect-square w-full overflow-hidden rounded border border-neutral-200 bg-white"
              title={item.filename}
              aria-label={adminT('media.use', {
                name: item.alt || item.filename,
              })}
            >
              {isVideoItem(item) ? (
                <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-neutral-900 text-white">
                  <span aria-hidden className="text-lg">
                    ▶
                  </span>
                  <span className="px-1 text-[9px] uppercase tracking-wide text-neutral-300">
                    {adminT('markdown.mediaVideoLabel')}
                  </span>
                </span>
              ) : (
                <MediaImg
                  src={item.url}
                  alt={item.alt ?? ''}
                  width={96}
                  className="h-full w-full object-cover"
                />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
