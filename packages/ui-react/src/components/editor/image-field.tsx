/** Image field: preview, upload, media library picker, and AI generate/edit. */
import { useEffect, useRef, useState } from 'react'
import {
  aiImage,
  deleteUploadedMedia,
  getUploadedMedia,
  listUploadedMedia,
  updateUploadedMedia,
  uploadImage,
} from '@tanstack/cms-api/start'
import { MediaImg, isCmsMediaUrl } from '../../lib/media-img'
import { useCmsAuth } from '../../lib/auth'
import { adminT } from '../../lib/i18n'
import type { MediaItem } from '@tanstack/cms-api'

export function ImageField({
  value,
  onChange,
}: {
  value: string
  onChange: (v: string) => void
}) {
  const { ai } = useCmsAuth()
  const hasImageAi = Boolean(ai?.image)
  const fileRef = useRef<HTMLInputElement>(null)
  const [instruction, setInstruction] = useState('')
  const [proposed, setProposed] = useState<string | null>(null)
  const [busy, setBusy] = useState<null | 'upload' | 'ai'>(null)
  const [error, setError] = useState<string | null>(null)
  const [showLibrary, setShowLibrary] = useState(false)
  const [libraryItems, setLibraryItems] = useState<Array<MediaItem>>([])
  const [libraryBusy, setLibraryBusy] = useState(false)
  const [current, setCurrent] = useState<MediaItem | null>(null)
  const [alt, setAlt] = useState('')
  const [altState, setAltState] = useState<null | 'saving' | 'saved'>(null)

  useEffect(() => {
    setCurrent(null)
    setAlt('')
    setAltState(null)
    if (!value || !isCmsMediaUrl(value)) return
    let cancelled = false
    getUploadedMedia({ data: { urlOrId: value } })
      .then((item) => {
        if (cancelled || !item) return
        setCurrent(item)
        setAlt(item.alt ?? '')
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [value])

  async function saveAlt() {
    if (!current || alt === (current.alt ?? '')) return
    setAltState('saving')
    setError(null)
    try {
      const item = await updateUploadedMedia({
        data: { urlOrId: current.url, alt },
      })
      setCurrent(item)
      setLibraryItems((items) =>
        items.map((i) => (i.id === item.id ? item : i)),
      )
      setAltState('saved')
    } catch (e) {
      setAltState(null)
      setError(e instanceof Error ? e.message : adminT('media.altFailed'))
    }
  }

  async function toggleLibrary() {
    if (showLibrary) {
      setShowLibrary(false)
      return
    }
    setShowLibrary(true)
    setLibraryBusy(true)
    try {
      const { items } = await listUploadedMedia({ data: { limit: 120 } })
      setLibraryItems(items)
    } catch {
      setLibraryItems([])
    } finally {
      setLibraryBusy(false)
    }
  }

  async function handleDeleteMedia(urlOrId: string) {
    setLibraryBusy(true)
    setError(null)
    try {
      try {
        await deleteUploadedMedia({ data: { urlOrId } })
      } catch (e) {
        const message =
          e instanceof Error ? e.message : adminT('editor.deleteFailed')
        if (
          !/used by/i.test(message) ||
          !window.confirm(adminT('media.confirmForceDelete', { message }))
        ) {
          setError(message)
          return
        }
        await deleteUploadedMedia({ data: { urlOrId, force: true } })
      }
      const { items } = await listUploadedMedia({ data: { limit: 120 } })
      setLibraryItems(items)
      if (value === urlOrId) onChange('')
    } finally {
      setLibraryBusy(false)
    }
  }

  async function onUpload(file: File) {
    setBusy('upload')
    setError(null)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      const { url } = await uploadImage({
        data: { dataUrl, filename: file.name },
      })
      onChange(url)
      setProposed(null)
      if (showLibrary) {
        const { items } = await listUploadedMedia({ data: { limit: 120 } })
        setLibraryItems(items)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : adminT('media.uploadFailed'))
    } finally {
      setBusy(null)
    }
  }

  async function onAi() {
    setBusy('ai')
    setError(null)
    try {
      const { url } = await aiImage({
        data: { instruction, src: value || undefined },
      })
      setProposed(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : adminT('media.aiFailed'))
    } finally {
      setBusy(null)
    }
  }

  const editing = Boolean(value)

  return (
    <div className="rounded-md border border-neutral-300 p-3">
      <div className="flex gap-4">
        <div className="flex h-32 w-32 shrink-0 items-center justify-center overflow-hidden rounded-md bg-neutral-100 text-xs text-neutral-400">
          {value ? (
            <MediaImg
              src={value}
              alt={current?.alt ?? ''}
              width={128}
              className="h-full w-full object-cover"
            />
          ) : (
            adminT('media.noImage')
          )}
        </div>
        <div className="flex-1 space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy !== null}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            >
              {adminT(busy === 'upload' ? 'media.uploading' : 'media.upload')}
            </button>
            <button
              type="button"
              onClick={() => void toggleLibrary()}
              className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
            >
              {adminT(showLibrary ? 'media.hideLibrary' : 'media.library')}
            </button>
            {value && (
              <button
                type="button"
                onClick={() => {
                  onChange('')
                  setProposed(null)
                }}
                className="rounded-md px-3 py-1.5 text-xs font-medium text-neutral-500 ring-1 ring-neutral-300"
              >
                {adminT('media.remove')}
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void onUpload(file)
                e.target.value = ''
              }}
            />
          </div>
          {current && (
            <label className="block text-xs text-neutral-600">
              <span className="mb-1 flex items-center gap-2">
                {adminT('media.altText')}
                {altState && (
                  <span className="text-neutral-400" aria-live="polite">
                    {adminT(
                      altState === 'saving'
                        ? 'media.altSaving'
                        : 'media.altSaved',
                    )}
                  </span>
                )}
              </span>
              <input
                value={alt}
                maxLength={1000}
                onChange={(e) => {
                  setAlt(e.target.value)
                  setAltState(null)
                }}
                onBlur={() => void saveAlt()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void saveAlt()
                  }
                }}
                placeholder={adminT('media.altPlaceholder')}
                data-testid="media-alt"
                className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-xs"
              />
            </label>
          )}
          {hasImageAi && (
            <>
              <div className="flex gap-2">
                <input
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder={adminT(
                    editing
                      ? 'media.aiEditPlaceholder'
                      : 'media.aiGeneratePlaceholder',
                  )}
                  aria-label={adminT(
                    editing
                      ? 'media.aiEditPlaceholder'
                      : 'media.aiGeneratePlaceholder',
                  )}
                  className="flex-1 rounded-md border border-neutral-300 px-2 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void onAi()}
                  disabled={busy !== null || instruction.trim() === ''}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                >
                  {adminT(
                    busy === 'ai'
                      ? 'media.generating'
                      : editing
                        ? 'media.edit'
                        : 'media.generate',
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {showLibrary && (
        <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-neutral-700">
            <span>
              {adminT('media.libraryCount', { count: libraryItems.length })}
            </span>
            {libraryBusy && (
              <span className="text-neutral-400">
                {adminT('media.loading')}
              </span>
            )}
          </div>
          {libraryItems.length === 0 ? (
            <p className="text-xs text-neutral-400">{adminT('media.empty')}</p>
          ) : (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {libraryItems.map((item) => {
                const active = value === item.url
                return (
                  <div
                    key={item.id}
                    className={`group relative overflow-hidden rounded border bg-white ${
                      active
                        ? 'border-indigo-600 ring-2 ring-indigo-600'
                        : 'border-neutral-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onChange(item.url)
                        setProposed(null)
                      }}
                      className="block aspect-square w-full overflow-hidden"
                      title={item.filename}
                      aria-label={adminT('media.use', {
                        name: item.alt || item.filename,
                      })}
                    >
                      <MediaImg
                        src={item.url}
                        alt={item.alt ?? ''}
                        width={96}
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMedia(item.url)}
                      disabled={libraryBusy}
                      className="absolute top-1 right-1 hidden rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white group-hover:block hover:bg-red-600"
                      title={adminT('media.deleteFile')}
                      aria-label={adminT('media.delete', {
                        name: item.filename,
                      })}
                    >
                      ✕
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}

      {proposed && (
        <div className="mt-3 rounded-md border border-indigo-200 bg-indigo-50 p-3">
          <p className="mb-2 text-xs font-semibold text-indigo-900">
            {adminT('media.proposed')}
          </p>
          <div className="flex items-center gap-4">
            <MediaImg
              src={proposed}
              alt={adminT('media.proposed')}
              className="h-32 w-32 rounded-md object-cover"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  onChange(proposed)
                  setProposed(null)
                }}
                className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                {adminT('diff.approve')}
              </button>
              <button
                type="button"
                onClick={() => setProposed(null)}
                className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300"
              >
                {adminT('media.discard')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
