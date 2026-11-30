import { useEffect, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { hasPermission } from '@tanstack/cms-core'
import {
  deleteUploadedMedia,
  getMediaUsage,
  listUploadedMedia,
  updateUploadedMedia,
  uploadMedia,
} from '@tanstack/cms-api/start'
import { AdminShell } from '../primitives'
import { MediaImg } from '../lib/media-img'
import { adminT } from '../lib/i18n'
import { routeSession, useCan } from '../lib/auth'
import type { MediaItem } from '@tanstack/cms-api'
import '../app-renderers'

const PAGE = 60
type MediaKind = 'image' | 'video' | 'audio' | 'doc'
const KINDS: Array<{ value: '' | MediaKind; label: string }> = [
  { value: '', label: adminT('media.filterAll') },
  { value: 'image', label: adminT('media.filterImage') },
  { value: 'video', label: adminT('media.filterVideo') },
  { value: 'audio', label: adminT('media.filterAudio') },
  { value: 'doc', label: adminT('media.filterDoc') },
]

export const Route = createFileRoute('/media')({
  loader: async ({ context }) => {
    const session = routeSession(context)
    if (!hasPermission(session, 'content.read')) {
      return { items: [] as Array<MediaItem>, total: 0 }
    }
    const { items, total } = await listUploadedMedia({ data: { limit: PAGE } })
    return { items, total }
  },
  component: MediaLibraryPage,
})

function isImage(item: MediaItem): boolean {
  return item.kind === 'image' || item.mime.startsWith('image/')
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function MediaLibraryPage() {
  const initial = Route.useLoaderData()
  const canUpload = useCan('media.upload')
  const canDelete = useCan('media.delete')
  const fileRef = useRef<HTMLInputElement>(null)

  const [items, setItems] = useState<Array<MediaItem>>(initial.items)
  const [total, setTotal] = useState(initial.total)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<'' | MediaKind>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState<MediaItem | null>(null)
  const first = useRef(true)

  async function load(opts: {
    search: string
    kind: '' | MediaKind
    offset: number
    append: boolean
  }) {
    setBusy(true)
    setError(null)
    try {
      const { items: list, total: t } = await listUploadedMedia({
        data: {
          limit: PAGE,
          offset: opts.offset,
          ...(opts.search ? { search: opts.search } : {}),
          ...(opts.kind ? { kind: opts.kind } : {}),
        },
      })
      setTotal(t)
      setItems((prev) => (opts.append ? [...prev, ...list] : list))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Refetch from the top when the search text or kind filter changes (debounced).
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const t = setTimeout(
      () => void load({ search, kind, offset: 0, append: false }),
      250,
    )
    return () => clearTimeout(t)
  }, [search, kind])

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
      await uploadMedia({ data: { dataUrl, filename: file.name } })
      await load({ search, kind, offset: 0, append: false })
    } catch (e) {
      setError(e instanceof Error ? e.message : adminT('media.uploadFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AdminShell>
      <div className="space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[var(--cms-admin-fg-strong)]">
              {adminT('media.library')}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--cms-admin-muted)]">
              {adminT('media.showingCount', { shown: items.length, total })}
            </p>
          </div>
          {canUpload && (
            <>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {adminT(busy ? 'media.uploading' : 'media.upload')}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*,video/*,audio/*,.pdf"
                className="hidden"
                data-testid="media-library-file"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void onUpload(file)
                  e.target.value = ''
                }}
              />
            </>
          )}
        </header>

        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 bg-white p-3">
          <label className="relative min-w-[14rem] flex-1">
            <span className="sr-only">{adminT('media.search')}</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={adminT('media.searchPlaceholder')}
              className="w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm outline-none focus:border-indigo-500"
            />
          </label>
          <div
            role="radiogroup"
            aria-label={adminT('media.filterAll')}
            className="flex items-center gap-1 rounded-md bg-neutral-100 p-1"
          >
            {KINDS.map((k) => {
              const activeKind = kind === k.value
              return (
                <button
                  key={k.value || 'all'}
                  type="button"
                  role="radio"
                  aria-checked={activeKind}
                  onClick={() => setKind(k.value)}
                  className={
                    activeKind
                      ? 'rounded bg-white px-2.5 py-1 text-xs font-medium text-neutral-900 shadow-2xs'
                      : 'rounded px-2.5 py-1 text-xs font-medium text-neutral-600 hover:text-neutral-900'
                  }
                >
                  {k.label}
                </button>
              )
            })}
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-12 text-center text-sm text-[var(--cms-admin-muted)]">
            {busy ? adminT('media.loading') : adminT('media.empty')}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => setActive(item)}
                  className="group block w-full overflow-hidden rounded-lg border border-neutral-200 bg-white text-left transition hover:border-indigo-300 hover:shadow-2xs"
                  aria-label={item.filename}
                >
                  <span className="flex aspect-square w-full items-center justify-center overflow-hidden bg-neutral-100">
                    {isImage(item) ? (
                      <MediaImg
                        src={item.url}
                        alt={item.alt ?? ''}
                        width={200}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex flex-col items-center gap-1 text-neutral-500">
                        <span aria-hidden className="text-2xl">
                          {item.kind === 'video'
                            ? '▶'
                            : item.kind === 'audio'
                              ? '♪'
                              : '📄'}
                        </span>
                        <span className="text-[10px] font-medium uppercase">
                          {item.ext}
                        </span>
                      </span>
                    )}
                  </span>
                  <span className="block truncate px-2 py-1.5 text-xs text-neutral-700">
                    {item.filename}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {items.length < total && (
          <div className="text-center">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void load({ search, kind, offset: items.length, append: true })
              }
              className="rounded-md bg-white px-4 py-1.5 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50 disabled:opacity-40"
            >
              {adminT('media.loadMore')}
            </button>
          </div>
        )}
      </div>

      {active && (
        <MediaDetail
          item={active}
          canDelete={canDelete}
          canEdit={canUpload}
          onClose={() => setActive(null)}
          onSaved={(updated) => {
            setItems((prev) =>
              prev.map((i) => (i.id === updated.id ? updated : i)),
            )
            setActive(updated)
          }}
          onDeleted={(id) => {
            setItems((prev) => prev.filter((i) => i.id !== id))
            setTotal((t) => Math.max(0, t - 1))
            setActive(null)
          }}
        />
      )}
    </AdminShell>
  )
}

function MediaDetail({
  item,
  canEdit,
  canDelete,
  onClose,
  onSaved,
  onDeleted,
}: {
  item: MediaItem
  canEdit: boolean
  canDelete: boolean
  onClose: () => void
  onSaved: (item: MediaItem) => void
  onDeleted: (id: string) => void
}) {
  const [alt, setAlt] = useState(item.alt ?? '')
  const [caption, setCaption] = useState(item.caption ?? '')
  const [credit, setCredit] = useState(item.credit ?? '')
  const [filename] = useState(item.filename)
  const [tags, setTags] = useState((item.tags ?? []).join(', '))
  const [usage, setUsage] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  // Show how many documents reference this item so deletion is an informed choice.
  useEffect(() => {
    let live = true
    void getMediaUsage({ data: { urlOrId: item.id } })
      .then((rows) => live && setUsage(rows.length))
      .catch(() => live && setUsage(null))
    return () => {
      live = false
    }
  }, [item.id])

  async function save() {
    setBusy(true)
    setStatus(null)
    try {
      const updated = await updateUploadedMedia({
        data: {
          urlOrId: item.id,
          alt,
          caption,
          credit,
          filename,
          tags: tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
      })
      onSaved(updated)
      setStatus(adminT('media.altSaved'))
    } catch (e) {
      setStatus(e instanceof Error ? e.message : adminT('media.metaFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    const inUse = (usage ?? 0) > 0
    const message = inUse
      ? adminT('media.inUseCount', { count: usage ?? 0 })
      : adminT('media.deleteConfirm')
    if (
      !window.confirm(
        inUse ? adminT('media.confirmForceDelete', { message }) : message,
      )
    ) {
      return
    }
    setBusy(true)
    setStatus(null)
    try {
      await deleteUploadedMedia({ data: { urlOrId: item.id, force: inUse } })
      onDeleted(item.id)
    } catch (e) {
      setStatus(e instanceof Error ? e.message : adminT('media.metaFailed'))
    } finally {
      setBusy(false)
    }
  }

  const field =
    'w-full rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm outline-none focus:border-indigo-500'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.filename}
      className="fixed inset-0 z-40 flex justify-end bg-black/30"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-neutral-900">
            {adminT('media.details')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100"
          >
            {adminT('media.close')}
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50">
            {isImage(item) ? (
              <MediaImg
                src={item.url}
                alt={item.alt ?? ''}
                width={400}
                className="max-h-64 w-full object-contain"
              />
            ) : (
              <div className="flex h-40 items-center justify-center text-4xl text-neutral-400">
                {item.kind === 'video'
                  ? '▶'
                  : item.kind === 'audio'
                    ? '♪'
                    : '📄'}
              </div>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-1 text-xs text-neutral-500">
            <dt>{item.mime}</dt>
            <dd className="text-right">{fileSize(item.sizeBytes)}</dd>
            {item.width && item.height ? (
              <>
                <dt>&nbsp;</dt>
                <dd className="text-right">
                  {item.width} × {item.height}
                </dd>
              </>
            ) : null}
            {usage !== null && (
              <>
                <dt className="col-span-2 mt-1 text-neutral-600">
                  {adminT('media.inUseCount', { count: usage })}
                </dt>
              </>
            )}
          </dl>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-neutral-700">
              {adminT('media.altText')}
            </span>
            <input
              className={field}
              value={alt}
              disabled={!canEdit}
              onChange={(e) => setAlt(e.target.value)}
              placeholder={adminT('media.altPlaceholder')}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-neutral-700">
              {adminT('media.caption')}
            </span>
            <input
              className={field}
              value={caption}
              disabled={!canEdit}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={adminT('media.captionPlaceholder')}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-neutral-700">
              {adminT('media.credit')}
            </span>
            <input
              className={field}
              value={credit}
              disabled={!canEdit}
              onChange={(e) => setCredit(e.target.value)}
              placeholder={adminT('media.creditPlaceholder')}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-neutral-700">
              {adminT('media.tags')}
            </span>
            <input
              className={field}
              value={tags}
              disabled={!canEdit}
              onChange={(e) => setTags(e.target.value)}
              placeholder={adminT('media.tagsPlaceholder')}
            />
          </label>

          {status && <p className="text-xs text-neutral-600">{status}</p>}
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-neutral-200 px-4 py-3">
          {canDelete ? (
            <button
              type="button"
              onClick={() => void remove()}
              disabled={busy}
              className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-red-700 ring-1 ring-red-300 hover:bg-red-50 disabled:opacity-40"
            >
              {adminT('media.deleteFile')}
            </button>
          ) : (
            <span />
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy}
              className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            >
              {adminT('media.save')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
