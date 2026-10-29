import { useEffect, useRef, useState } from 'react'
import {
  Link,
  createFileRoute,
  useBlocker,
  useRouter,
} from '@tanstack/react-router'
import {
  adminPath,
  canAccessCollection,
  canReadField,
  canWriteField,
  collectRelations,
  collections,
  contentLocales,
  emptyDoc,
  isCollectionReadOnly,
  isFieldVisible,
} from '@tanstack/cms-core'
import * as api from '@tanstack/cms-api/start'
import {
  createPreviewToken,
  discardDraft,
  getDocEditorMeta,
  getDocument,
  listDocumentSummaries,
  proposeEdit,
  restoreDocRevision,
  saveDoc,
} from '@tanstack/cms-api/start'
import { routeSession, useCan, useCmsAuth } from '../lib/auth'
import { AdminShell } from '../components/admin-shell'
import { adminT } from '../lib/i18n'
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '../lib/datetime'
import { editorError } from '../lib/editor-errors'
import type { EditorError } from '../lib/editor-errors'
import { FieldInput } from '../components/editor/field-input'
import type { FieldAccessContext } from '../components/editor/field-input'
import { LocaleControls } from '../components/editor/locale-controls'
import { Diff } from '../components/editor/diff'
import { CommentsPanel } from '../components/editor/comments-panel'
import { AssigneePanel } from '../components/editor/assignee-panel'
import type { Collection, Doc, JsonValue } from '@tanstack/cms-core'

/** Prefill for a new document, used by "Add translation". */
interface EditSearch {
  locale?: string
  translationOf?: string
}

export const Route = createFileRoute('/edit/$collection/$id')({
  validateSearch: (search: Record<string, unknown>): EditSearch => ({
    locale:
      typeof search.locale === 'string' && search.locale
        ? search.locale
        : undefined,
    translationOf:
      typeof search.translationOf === 'string' && search.translationOf
        ? search.translationOf
        : undefined,
  }),
  loader: async ({ params, context }) => {
    const collection = collections()[params.collection]
    if (
      !collection ||
      !canAccessCollection(routeSession(context), collection, 'read')
    ) {
      return {
        doc: undefined,
        store: {},
        revisions: [],
        translations: [],
        references: [],
        isPending: false,
        pendingVersion: 0,
        hasDraft: false,
        livePublished: false,
        hasCollection: false,
      }
    }
    const [loaded, meta] = await Promise.all([
      getDocument({ data: { collection: params.collection, id: params.id } }),
      getDocEditorMeta({
        data: { collection: params.collection, id: params.id },
      }),
    ])
    // Relation pickers search on demand; preload titles for the selected ids.
    const selected = new Map<string, Set<string>>()
    for (const ref of collectRelations(
      collection.fields,
      loaded.doc ?? undefined,
    )) {
      if (
        !canAccessCollection(
          routeSession(context),
          collections()[ref.target],
          'read',
        )
      ) {
        continue
      }
      const ids = selected.get(ref.target) ?? new Set<string>()
      ids.add(ref.id)
      selected.set(ref.target, ids)
    }
    const store: Record<string, Record<string, Doc>> = {}
    await Promise.all(
      [...selected].map(async ([target, ids]) => {
        const titleField = collections()[target]?.titleField ?? 'title'
        const { items } = await listDocumentSummaries({
          data: { collection: target, ids: [...ids], limit: 500 },
        })
        store[target] = Object.fromEntries(
          items.map((item) => [item.id, { [titleField]: item.title }]),
        )
      }),
    )
    return {
      doc: loaded.doc ?? undefined,
      isPending: loaded.isPending,
      pendingVersion: loaded.pendingVersion ?? 0,
      hasDraft: loaded.pendingSource === 'draft',
      livePublished: loaded.livePublished,
      store,
      revisions: meta.revisions,
      translations: meta.translations,
      references: meta.references,
      hasCollection: true,
    }
  },
  component: EditorRoute,
})

/** Remount per document, so moving between documents resets editor state. */
function EditorRoute() {
  const { collection, id } = Route.useParams()
  return <Editor key={`${collection}/${id}`} />
}

/** The document's public URL from `collection.path`, if the app defines one. */
function safeSitePath(collection: Collection, doc: Doc, id: string) {
  try {
    return collection.path?.(doc, id) ?? null
  } catch {
    return null
  }
}

function Editor() {
  const auth = useCmsAuth()
  const { ai } = auth
  const hasTextAi = Boolean(ai?.text)
  const { collection: collectionName, id } = Route.useParams()
  const [saved, setSavedState] = useState<false | 'saved' | 'staged' | 'draft'>(
    false,
  )
  const setSaved = (v: boolean) => setSavedState(v ? 'saved' : false)
  const {
    doc: loaded,
    store,
    revisions,
    translations,
    references,
    hasDraft,
    livePublished,
    hasCollection,
    pendingVersion,
  } = Route.useLoaderData()
  const canPublish = useCan('publish', collectionName, loaded)
  const canDelete = useCan('delete', collectionName, loaded)
  /** Edits to a live document are drafts until explicitly published. */
  const draftMode = livePublished && canPublish
  const canWrite = useCan(loaded ? 'update' : 'create', collectionName, loaded)
  const canCreate = useCan('create', collectionName)
  const router = useRouter()
  const collection = collections()[collectionName]

  const prefill = Route.useSearch()
  const [doc, setDoc] = useState<Doc>(() => {
    if (!collection) return {}
    if (loaded) return { ...emptyDoc(collection), ...loaded }
    const seed: Doc = {}
    if (prefill.locale) seed.locale = prefill.locale
    if (prefill.translationOf) seed.translationOf = prefill.translationOf
    return { ...emptyDoc(collection), ...seed }
  })
  const [instruction, setInstruction] = useState('')
  const [proposed, setProposed] = useState<Doc | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setErrorState] = useState<
    (EditorError & { publish?: boolean }) | null
  >(null)
  const setError = (e: unknown, fallback?: string, publish?: boolean) =>
    setErrorState(
      e === null
        ? null
        : {
            ...editorError(e, fallback ?? adminT('editor.saveFailed')),
            publish,
          },
    )
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [previewShared, setPreviewShared] = useState(false)
  const [baseRevision, setBaseRevision] = useState<number | undefined>(
    typeof loaded?._revision === 'number' ? loaded._revision : undefined,
  )
  // The last loaded or saved state; edits that differ from it are unsaved.
  const [cleanJson, setCleanJson] = useState(() => JSON.stringify(doc))
  const markClean = (d: Doc) => setCleanJson(JSON.stringify(d))
  const dirty = canWrite && JSON.stringify(doc) !== cleanJson
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const leaving = useRef(false)
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current && !leaving.current,
    enableBeforeUnload: () => dirtyRef.current && !leaving.current,
    withResolver: true,
  })
  const saveShortcut = useRef<() => void>(() => {})
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === 's'
      ) {
        e.preventDefault()
        saveShortcut.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!hasCollection || !collection) {
    return (
      <AdminShell>
        <p className="text-red-600">
          {adminT('editor.unknownCollection', { name: collectionName })}
        </p>
      </AdminShell>
    )
  }

  const sitePath = loaded || saved ? safeSitePath(collection, doc, id) : null
  // Field rules see the stored document (the draft on create), as on the server.
  const fieldAccess: FieldAccessContext = { session: auth, doc: loaded ?? doc }

  const set = (name: string, value: JsonValue) => {
    setDoc((d) => ({ ...d, [name]: value }))
    setSaved(false)
  }

  async function onPropose() {
    setBusy(true)
    setError(null)
    setProposed(null)
    try {
      const next = await proposeEdit({
        data: { collection: collectionName, id, instruction, current: doc },
      })
      setProposed(next)
    } catch (e) {
      setError(e, adminT('agent.failed'))
    } finally {
      setBusy(false)
    }
  }

  /** `overwrite` drops the optimistic-concurrency check after a CONFLICT. */
  async function onSave(publish?: boolean, overwrite?: boolean) {
    setBusy(true)
    setError(null)
    try {
      const result = await saveDoc({
        data: {
          collection: collectionName,
          id,
          doc,
          expectedRevision: overwrite ? undefined : baseRevision,
          expectedPendingVersion: overwrite ? undefined : pendingVersion,
          publish,
        },
      })
      if (result.staged) {
        setSavedState('staged')
      } else if ('draft' in result && result.draft) {
        setSavedState('draft')
      } else {
        if (typeof result.doc._revision === 'number') {
          setBaseRevision(result.doc._revision)
        }
        setSaved(true)
      }
      markClean(doc)
      await router.invalidate()
    } catch (e) {
      setError(e, adminT('editor.saveFailed'), publish)
    } finally {
      setBusy(false)
    }
  }

  async function onReloadLatest() {
    setBusy(true)
    setError(null)
    try {
      await router.invalidate()
      const fresh = await getDocument({
        data: { collection: collectionName, id },
      })
      const next = { ...emptyDoc(collection), ...fresh.doc }
      setDoc(next)
      markClean(next)
      setBaseRevision(
        typeof fresh.doc?._revision === 'number'
          ? fresh.doc._revision
          : undefined,
      )
      setSaved(false)
    } catch (e) {
      setError(e, adminT('editor.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  // Ctrl/⌘+S never publishes a live document: it saves a draft.
  saveShortcut.current = () => {
    if (canWrite && !busy) void onSave(draftMode ? false : undefined)
  }

  async function onDiscardDraft() {
    setBusy(true)
    setError(null)
    try {
      await discardDraft({ data: { collection: collectionName, id } })
      await router.invalidate()
      const fresh = await getDocument({
        data: { collection: collectionName, id },
      })
      const next = { ...emptyDoc(collection), ...fresh.doc }
      setDoc(next)
      markClean(next)
      setSaved(false)
    } catch (e) {
      setError(e, adminT('editor.discardFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function onSharePreview() {
    setBusy(true)
    setError(null)
    try {
      const { token } = await createPreviewToken({
        data: { collection: collectionName, id },
      })
      const url = `${window.location.origin}/preview/${encodeURIComponent(
        collectionName,
      )}/${encodeURIComponent(id)}?t=${encodeURIComponent(token)}`
      try {
        await navigator.clipboard.writeText(url)
      } catch {
        // Clipboard may be unavailable (insecure context): fall back to a prompt.
        window.prompt(adminT('editor.sharePreview'), url)
      }
      setPreviewShared(true)
      window.setTimeout(() => setPreviewShared(false), 3000)
    } catch (e) {
      setError(e, adminT('editor.previewLinkFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function onDelete() {
    setBusy(true)
    setError(null)
    try {
      const deleteDocFn = (
        api as {
          deleteDoc?: (opts: {
            data: { collection: string; id: string }
          }) => Promise<unknown>
        }
      ).deleteDoc
      if (!deleteDocFn) {
        throw new Error(adminT('editor.deleteUnavailable'))
      }
      await deleteDocFn({ data: { collection: collectionName, id } })
      leaving.current = true
      await router.invalidate()
      await router.navigate({ to: adminPath('/content') })
    } catch (e) {
      leaving.current = false
      setError(e, adminT('editor.deleteFailed'))
      setConfirmingDelete(false)
    } finally {
      setBusy(false)
    }
  }

  async function onRestoreRevision(revisionId: string) {
    setBusy(true)
    setError(null)
    try {
      const res = await restoreDocRevision({
        data: { collection: collectionName, id, revisionId },
      })
      const restored = res.doc as Doc
      setDoc(restored)
      markClean(restored)
      setBaseRevision(
        typeof restored._revision === 'number' ? restored._revision : undefined,
      )
      setSaved(true)
      await router.invalidate()
    } catch (e) {
      setError(e, adminT('editor.restoreFailed'))
    } finally {
      setBusy(false)
    }
  }

  const publishAt = typeof doc.publishAt === 'string' ? doc.publishAt : ''
  const unpublishAt = typeof doc.unpublishAt === 'string' ? doc.unpublishAt : ''
  const i18n = contentLocales()
  const locale =
    typeof doc.locale === 'string' && doc.locale
      ? doc.locale
      : (i18n?.defaultLocale ?? 'en')
  const translationOf =
    typeof doc.translationOf === 'string' ? doc.translationOf : ''
  const hasExplicitPublishedField = collection.fields.some(
    (f) => f.name === 'published' && f.type === 'boolean',
  )

  return (
    <AdminShell>
      <div className="grid grid-cols-[1fr_20rem] gap-8">
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">
              <Link
                to={adminPath('/content')}
                className="text-neutral-400 hover:underline"
              >
                {collection.label}
              </Link>{' '}
              / {id}
              {typeof doc._revision === 'number' && (
                <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-normal text-neutral-500">
                  v{doc._revision}
                </span>
              )}
              {draftMode && (hasDraft || saved === 'draft') && (
                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-normal text-amber-800">
                  {adminT('editor.draftBadge')}
                </span>
              )}
              {isCollectionReadOnly(collection) && (
                <span className="ml-2 rounded bg-neutral-200 px-1.5 py-0.5 text-xs font-normal uppercase text-neutral-600">
                  {adminT('content.readOnly')}
                </span>
              )}
            </h2>
            <div className="flex items-center gap-2 whitespace-nowrap">
              {sitePath && (
                // Plain anchor: `collection.path` URLs belong to the app's
                // routes, which the admin's route tree doesn't know.
                <a
                  href={sitePath}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-indigo-600 ring-1 ring-indigo-200 hover:bg-indigo-50"
                >
                  {adminT('editor.viewOnSite')}
                </a>
              )}
              {canWrite && Boolean(loaded) && !collection.isSingleton && (
                <button
                  type="button"
                  onClick={() => void onSharePreview()}
                  disabled={busy}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50 disabled:opacity-40"
                >
                  {previewShared
                    ? adminT('editor.previewLinkCopied')
                    : adminT('editor.sharePreview')}
                </button>
              )}
              {Boolean(loaded || saved) &&
                !collection.isSingleton &&
                canDelete &&
                (confirmingDelete ? (
                  <div
                    role="alertdialog"
                    aria-label={adminT('editor.deleteConfirm')}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setConfirmingDelete(false)
                    }}
                    className="flex items-center gap-1.5 rounded-md bg-red-50 px-2.5 py-1 ring-1 ring-red-200"
                  >
                    <span className="text-xs font-medium text-red-800">
                      {references.length > 0
                        ? adminT('editor.deleteConfirmReferenced', {
                            count: references.length,
                          })
                        : adminT('editor.deleteConfirm')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onDelete()}
                      disabled={busy}
                      className="rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
                    >
                      {adminT('editor.confirm')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      disabled={busy}
                      className="rounded bg-white px-2 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-50"
                    >
                      {adminT('editor.cancel')}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={busy}
                    className="rounded-md px-3 py-1.5 text-sm font-medium text-red-600 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-40"
                  >
                    {adminT('editor.delete')}
                  </button>
                ))}
              {canWrite && draftMode && (hasDraft || saved === 'draft') && (
                <button
                  type="button"
                  onClick={() => void onDiscardDraft()}
                  disabled={busy}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-50 disabled:opacity-40"
                >
                  {adminT('editor.discardDraft')}
                </button>
              )}
              {canWrite && draftMode && (
                <button
                  type="button"
                  onClick={() => void onSave(false)}
                  disabled={busy}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-800 ring-1 ring-neutral-300 hover:bg-neutral-50 disabled:opacity-40"
                >
                  {saved === 'draft'
                    ? adminT('editor.draftSaved')
                    : adminT('editor.saveDraft')}
                </button>
              )}
              {canWrite && (
                <button
                  type="button"
                  title={adminT('editor.saveShortcut')}
                  onClick={() => void onSave(draftMode ? true : undefined)}
                  disabled={busy}
                  className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
                >
                  {saved === 'staged'
                    ? adminT('editor.submitted')
                    : saved === 'saved'
                      ? draftMode
                        ? adminT('editor.published')
                        : adminT('editor.saved')
                      : draftMode
                        ? adminT('editor.publishChanges')
                        : canPublish
                          ? adminT('editor.save')
                          : adminT('editor.submitForReview')}
                </button>
              )}
            </div>
          </div>

          <p role="status" aria-live="polite" className="sr-only">
            {saved === 'staged'
              ? adminT('editor.submitted')
              : saved === 'draft'
                ? adminT('editor.draftSaved')
                : saved === 'saved'
                  ? adminT('editor.saved')
                  : ''}
          </p>
          {blocker.status === 'blocked' && (
            <div
              role="alertdialog"
              aria-label={adminT('editor.unsavedChanges')}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              <span>{adminT('editor.unsavedChanges')}</span>
              <span className="flex gap-2">
                <button
                  type="button"
                  onClick={() => blocker.reset()}
                  className="rounded-md bg-white px-3 py-1 text-xs font-medium ring-1 ring-amber-300 hover:bg-amber-100"
                >
                  {adminT('editor.keepEditing')}
                </button>
                <button
                  type="button"
                  onClick={() => blocker.proceed()}
                  className="rounded-md bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700"
                >
                  {adminT('editor.leaveWithoutSaving')}
                </button>
              </span>
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="space-y-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              <p>
                {error.code === 'CONFLICT'
                  ? adminT('editor.conflict')
                  : Object.keys(error.fieldErrors).length > 0
                    ? adminT('editor.fieldErrors')
                    : error.message}
              </p>
              <div className="flex gap-2">
                {error.code === 'CONFLICT' && canWrite && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onReloadLatest()}
                      className="rounded-md bg-white px-3 py-1 text-xs font-medium ring-1 ring-red-200 hover:bg-red-100 disabled:opacity-40"
                    >
                      {adminT('editor.reloadLatest')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onSave(error.publish, true)}
                      className="rounded-md bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
                    >
                      {adminT('editor.overwrite')}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                >
                  {adminT('editor.dismiss')}
                </button>
              </div>
            </div>
          )}
          <fieldset
            disabled={!canWrite}
            className="m-0 min-w-0 space-y-5 border-0 p-0"
          >
            {collection.fields
              .filter((field) => canReadField(field, auth, fieldAccess.doc))
              .filter((field) => isFieldVisible(field, doc))
              .map((field) => (
                <FieldInput
                  key={field.name}
                  field={field}
                  value={doc[field.name]}
                  store={store}
                  changed={
                    proposed != null &&
                    JSON.stringify(proposed[field.name]) !==
                      JSON.stringify(doc[field.name])
                  }
                  disabled={!canWriteField(field, auth, fieldAccess.doc)}
                  access={fieldAccess}
                  error={error?.fieldErrors[field.name]}
                  onChange={(v) => set(field.name, v)}
                />
              ))}
          </fieldset>
        </div>

        <aside className="space-y-3">
          {hasTextAi && (
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold">
                {adminT('editor.agent')}
              </h3>
              <textarea
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                aria-label={adminT('editor.agent')}
                placeholder={adminT('editor.agentPlaceholder')}
                rows={4}
                className="w-full resize-none rounded-md border border-neutral-300 p-2 text-sm"
              />
              <button
                onClick={() => void onPropose()}
                disabled={busy || instruction.trim() === ''}
                className="mt-2 w-full rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {busy ? adminT('editor.thinking') : adminT('editor.propose')}
              </button>
            </div>
          )}

          {hasTextAi && proposed && (
            <Diff
              collection={collection}
              current={doc}
              proposed={proposed}
              onApprove={() => {
                setDoc(proposed)
                setProposed(null)
                setSaved(false)
              }}
              onReject={() => setProposed(null)}
            />
          )}

          {loaded && (
            <AssigneePanel
              collection={collectionName}
              id={id}
              {...(typeof doc._assignee === 'string' && doc._assignee
                ? { assignee: doc._assignee }
                : {})}
              canWrite={canWrite}
            />
          )}

          {loaded && <CommentsPanel collection={collectionName} id={id} />}

          <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-semibold">
              {adminT('editor.publishing')}
            </h3>
            {!hasExplicitPublishedField && (
              <label className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs cursor-pointer">
                <div>
                  <span className="block font-medium text-neutral-800">
                    {adminT('editor.published.label')}
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    {doc.published
                      ? adminT('editor.published.on')
                      : adminT('editor.published.off')}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(doc.published)}
                  onChange={(e) => set('published', e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>
            )}
            <label className="block text-xs">
              <span className="mb-1 block font-medium text-neutral-600">
                {adminT('editor.scheduledPublish')}
              </span>
              <div className="flex gap-1.5">
                <input
                  type="datetime-local"
                  value={toDatetimeLocalValue(publishAt)}
                  onChange={(e) => {
                    set('publishAt', fromDatetimeLocalValue(e.target.value))
                  }}
                  className="flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                />
                {publishAt && (
                  <button
                    type="button"
                    onClick={() => set('publishAt', '')}
                    className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
                  >
                    {adminT('editor.clear')}
                  </button>
                )}
              </div>
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-medium text-neutral-600">
                {adminT('editor.scheduledUnpublish')}
              </span>
              <div className="flex gap-1.5">
                <input
                  type="datetime-local"
                  value={toDatetimeLocalValue(unpublishAt)}
                  onChange={(e) => {
                    set('unpublishAt', fromDatetimeLocalValue(e.target.value))
                  }}
                  className="flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                />
                {unpublishAt && (
                  <button
                    type="button"
                    onClick={() => set('unpublishAt', '')}
                    className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
                  >
                    {adminT('editor.clear')}
                  </button>
                )}
              </div>
            </label>

            {i18n && (
              <LocaleControls
                collectionName={collectionName}
                id={id}
                locale={locale}
                translationOf={translationOf}
                existing={translations.map((t) => t.locale)}
                canCreate={canCreate}
                onLocaleChange={(code) => set('locale', code)}
              />
            )}

            {translations.length > 1 && (
              <div className="pt-1 text-xs">
                <div className="mb-1 font-medium text-neutral-600">
                  {adminT('editor.localeVariants')}
                </div>
                <ul className="space-y-1">
                  {translations.map((t) => (
                    <li
                      key={t.id}
                      className="flex items-center justify-between"
                    >
                      <Link
                        to={adminPath('/edit/$collection/$id')}
                        params={{ collection: collectionName, id: t.id }}
                        className="text-indigo-600 hover:underline"
                      >
                        [{t.locale}] {t.title}
                      </Link>
                      {t.isCanonical && (
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-500">
                          {adminT('editor.canonical')}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {references.length > 0 && (
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold">
                {adminT('editor.referencedBy', { count: references.length })}
              </h3>
              <ul className="max-h-48 divide-y divide-neutral-100 overflow-y-auto text-xs">
                {references.map((ref) => (
                  <li
                    key={`${ref.collection}/${ref.id}/${ref.field}`}
                    className="flex items-center justify-between py-1.5 first:pt-0 last:pb-0"
                  >
                    <Link
                      to={adminPath('/edit/$collection/$id')}
                      params={{ collection: ref.collection, id: ref.id }}
                      className="text-indigo-600 hover:underline"
                    >
                      {ref.title || ref.id}
                    </Link>
                    <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-500">
                      {ref.collection}.{ref.field}
                    </code>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {revisions.length > 0 && (
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold">
                {adminT('editor.revisions', { count: revisions.length })}
              </h3>
              <ul className="max-h-56 divide-y divide-neutral-100 overflow-y-auto text-xs">
                {revisions.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center justify-between py-2 first:pt-0 last:pb-0"
                  >
                    <div>
                      <div className="font-medium text-neutral-800">
                        v{r.revision}{' '}
                        <span className="font-normal text-neutral-500">
                          · {r.actor}
                        </span>
                      </div>
                      {r.summary && (
                        <div className="text-[11px] text-neutral-500">
                          {r.summary}
                        </div>
                      )}
                      <div className="text-[10px] text-neutral-400">
                        {new Date(r.createdAt).toLocaleString()}
                      </div>
                    </div>
                    {r.revision !== doc._revision && canPublish && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onRestoreRevision(r.id)}
                        className="rounded border border-neutral-300 px-2 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
                      >
                        {adminT('editor.restore')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </AdminShell>
  )
}
