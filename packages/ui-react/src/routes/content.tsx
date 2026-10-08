import { useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { collections, emptyDoc, getSlugField } from '@tanstack/cms-core'
import { listDocs, saveDoc } from '@tanstack/cms-api/start'
import { MediaImg } from '../lib/media-img'
import { AdminShell } from '../components/admin-shell'
import type { Collection, Doc } from '@tanstack/cms-core'

export const Route = createFileRoute('/content')({
  loader: () => listDocs(),
  component: Content,
})

type StatusFilter = 'all' | 'published' | 'draft' | 'scheduled'

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function getDocStatus(doc: Doc): 'published' | 'draft' | 'scheduled' {
  const isScheduled =
    typeof doc.publishAt === 'string' &&
    Boolean(doc.publishAt) &&
    !doc.published
  if (isScheduled) return 'scheduled'
  return doc.published ? 'published' : 'draft'
}

function Content() {
  const store = Route.useLoaderData()
  const router = useRouter()

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [creatingCollection, setCreatingCollection] = useState<string | null>(
    null,
  )
  const [newTitle, setNewTitle] = useState('')
  const [newId, setNewId] = useState('')
  const [idTouched, setIdTouched] = useState(false)
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  function openCreate(colName: string) {
    if (creatingCollection === colName) {
      setCreatingCollection(null)
      return
    }
    setCreatingCollection(colName)
    setNewTitle('')
    setNewId('')
    setIdTouched(false)
    setCreateError(null)
  }

  async function handleCreateSubmit(collection: Collection) {
    const cleanTitle = newTitle.trim()
    const cleanId = slugify(newId || cleanTitle)
    if (!cleanId) {
      setCreateError('Please enter a valid URL-safe document ID or title.')
      return
    }
    const existingDocs = store[collection.name] ?? {}
    if (existingDocs[cleanId]) {
      setCreateError(
        `A ${collection.label.toLowerCase()} with ID "${cleanId}" already exists.`,
      )
      return
    }

    setCreateBusy(true)
    setCreateError(null)
    try {
      const initialDoc: Doc = {
        ...emptyDoc(collection),
        [collection.titleField]: cleanTitle || cleanId,
      }
      const slugField = getSlugField(collection)
      if (slugField && !initialDoc[slugField]) {
        initialDoc[slugField] =
          collection.name === 'page' ? `/${cleanId}` : cleanId
      }
      await saveDoc({
        data: {
          collection: collection.name,
          id: cleanId,
          doc: initialDoc,
        },
      })
      setCreatingCollection(null)
      await router.invalidate()
      await router.navigate({
        to: '/edit/$collection/$id',
        params: { collection: collection.name, id: cleanId },
      })
    } catch (e) {
      setCreateError(
        e instanceof Error ? e.message : 'Failed to create document.',
      )
    } finally {
      setCreateBusy(false)
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filterTabs: Array<{ key: StatusFilter; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'published', label: 'Published' },
    { key: 'draft', label: 'Draft' },
    { key: 'scheduled', label: 'Scheduled' },
  ]

  return (
    <AdminShell>
      <div className="space-y-8">
        {/* Search & Status Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-3">
          <div className="relative flex-1 min-w-[14rem]">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search documents by title or ID…"
              className="w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm outline-none focus:border-indigo-500"
            />
          </div>
          <div className="flex items-center gap-1 rounded-md bg-neutral-100 p-1">
            {filterTabs.map((tab) => {
              const active = statusFilter === tab.key
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={
                    active
                      ? 'rounded bg-white px-2.5 py-1 text-xs font-medium text-neutral-900 shadow-2xs'
                      : 'rounded px-2.5 py-1 text-xs font-medium text-neutral-600 hover:text-neutral-900'
                  }
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>

        {Object.values(collections()).map((collection) => {
          const docs = store[collection.name] ?? {}
          const imageField =
            (collection as { imageField?: string }).imageField ??
            collection.fields.find((f) => f.type === 'image')?.name
          const hasImage = Boolean(imageField)

          const entries = Object.entries(docs).filter(([id, doc]) => {
            const title = String(doc[collection.titleField] ?? id)
            const matchesQuery =
              !normalizedQuery ||
              title.toLowerCase().includes(normalizedQuery) ||
              id.toLowerCase().includes(normalizedQuery)
            const status = getDocStatus(doc)
            const matchesStatus =
              statusFilter === 'all' || status === statusFilter
            return matchesQuery && matchesStatus
          })

          const isCreating = creatingCollection === collection.name
          const singletonId = Object.keys(docs)[0] ?? collection.name

          return (
            <section key={collection.name}>
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold">{collection.label}</h2>
                  {collection.isSingleton && (
                    <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-600">
                      singleton
                    </span>
                  )}
                </div>
                {collection.isSingleton ? (
                  <Link
                    to="/edit/$collection/$id"
                    params={{ collection: collection.name, id: singletonId }}
                    className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
                  >
                    Edit {collection.label} →
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => openCreate(collection.name)}
                    className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
                  >
                    {isCreating ? 'Cancel' : `+ New ${collection.label}`}
                  </button>
                )}
              </div>

              {isCreating && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleCreateSubmit(collection)
                  }}
                  className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 space-y-2.5"
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="block text-xs">
                      <span className="mb-1 block font-medium text-neutral-700">
                        Title
                      </span>
                      <input
                        autoFocus
                        type="text"
                        value={newTitle}
                        onChange={(e) => {
                          const val = e.target.value
                          setNewTitle(val)
                          if (!idTouched) {
                            setNewId(slugify(val))
                          }
                        }}
                        placeholder={`New ${collection.label.toLowerCase()} title…`}
                        className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-indigo-500"
                      />
                    </label>
                    <label className="block text-xs">
                      <span className="mb-1 block font-medium text-neutral-700">
                        Document ID / Slug
                      </span>
                      <input
                        type="text"
                        value={newId}
                        onChange={(e) => {
                          setIdTouched(true)
                          setNewId(slugify(e.target.value))
                        }}
                        placeholder="url-safe-id"
                        className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-sm outline-none focus:border-indigo-500"
                      />
                    </label>
                  </div>
                  {createError && (
                    <p className="text-xs text-red-600">{createError}</p>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCreatingCollection(null)}
                      className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={
                        createBusy || !slugify(newId || newTitle.trim())
                      }
                      className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
                    >
                      {createBusy ? 'Creating…' : 'Create & Edit →'}
                    </button>
                  </div>
                </form>
              )}

              <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white">
                {entries.map(([id, doc]) => {
                  const imageUrl =
                    imageField && typeof doc[imageField] === 'string'
                      ? (doc[imageField] as string)
                      : ''
                  return (
                    <li key={id}>
                      <Link
                        to="/edit/$collection/$id"
                        params={{ collection: collection.name, id }}
                        className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50"
                      >
                        {hasImage &&
                          (imageUrl ? (
                            <MediaImg
                              src={imageUrl}
                              className="h-10 w-16 shrink-0 rounded object-cover"
                            />
                          ) : (
                            <span className="h-10 w-16 shrink-0 rounded bg-neutral-100" />
                          ))}
                        <span className="flex-1 font-medium">
                          {String(doc[collection.titleField] ?? id)}
                          {typeof doc.locale === 'string' && doc.locale && (
                            <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium uppercase text-indigo-700">
                              {doc.locale}
                            </span>
                          )}
                        </span>
                        {typeof doc._revision === 'number' && (
                          <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-500">
                            v{doc._revision}
                          </span>
                        )}
                        {typeof doc.publishAt === 'string' &&
                        doc.publishAt &&
                        !doc.published ? (
                          <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                            scheduled ({doc.publishAt.slice(0, 10)})
                          </span>
                        ) : (
                          <span className="text-xs text-neutral-400">
                            {doc.published ? 'published' : 'draft'}
                          </span>
                        )}
                      </Link>
                    </li>
                  )
                })}
                {entries.length === 0 && (
                  <li className="px-4 py-3 text-sm text-neutral-400">
                    {Object.keys(docs).length === 0
                      ? 'No documents yet.'
                      : 'No matching documents.'}
                  </li>
                )}
              </ul>
            </section>
          )
        })}
      </div>
    </AdminShell>
  )
}
