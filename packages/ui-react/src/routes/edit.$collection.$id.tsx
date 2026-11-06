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
  collectRelations,
  collections,
  contentLocales,
  createDocEditorStore,
  documentPath,
  emptyDoc,
  isCollectionReadOnly,
} from '@tanstack/cms-core'
import { useStore } from '@tanstack/react-store'
import * as api from '@tanstack/cms-api/start'
import {
  act,
  createPreviewToken,
  getDocEditorMeta,
  getDocument,
  listDocumentSummaries,
  proposeEdit,
  restoreDocRevision,
  save,
} from '@tanstack/cms-api/start'
import { routeSession, useCan, useCmsAuth } from '../lib/auth'
import {
  AdminShell,
  AssigneePanel,
  CommentsPanel,
  Diff,
  DocForm,
  LocaleControls,
  useDocForm,
} from '../primitives'
import type { FieldAccessContext } from '../primitives'
import { adminT } from '../lib/i18n'
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '../lib/datetime'
import { editorError } from '../lib/editor-errors'
import type {
  ActionDescriptor,
  Collection,
  Doc,
  DocEditorSnapshot,
  JsonValue,
} from '@tanstack/cms-core'
import '../app-renderers'

/** Prefill for a new document, used by "Add translation". */
interface EditSearch {
  locale?: string
  translationOf?: string
}

/** What the editor's save buttons pass to `DocForm`'s `submit`. */
interface SaveMeta {
  publish?: boolean
  /** Drop the optimistic-concurrency check after a CONFLICT. */
  overwrite?: boolean
}

/**
 * Actions the editor runs with its save buttons (the ones that carry a
 * document) or not at all (`schedule` needs a time; the review queue has it).
 */
const SAVE_ACTIONS = new Set(['edit', 'draft', 'submit', 'import', 'schedule'])

const TONE_CLASSES: Record<NonNullable<ActionDescriptor['tone']>, string> = {
  primary: 'bg-green-600 text-white hover:bg-green-700',
  danger: 'text-red-600 ring-1 ring-red-200 hover:bg-red-50',
  default: 'text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50',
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
        state: null,
        availableActions: [],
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
      store,
      revisions: meta.revisions,
      translations: meta.translations,
      references: meta.references,
      state: meta.state,
      availableActions: meta.availableActions,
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

/** The document's public URL (`collection.path` or its `publicPrefix`), if any. */
function safeSitePath(collection: Collection, doc: Doc, id: string) {
  try {
    return documentPath(collection, doc, id)
  } catch {
    return null
  }
}

function Editor() {
  const { collection: collectionName } = Route.useParams()
  const { hasCollection } = Route.useLoaderData()
  const collection = collections()[collectionName]
  if (!hasCollection || !collection) {
    return (
      <AdminShell>
        <p className="text-red-600">
          {adminT('editor.unknownCollection', { name: collectionName })}
        </p>
      </AdminShell>
    )
  }
  return <DocumentEditor collection={collection} />
}

/**
 * The editor is composition: `DocForm` owns the fields' state and
 * validation, and the core editor store owns the baseline, the versions a
 * save sends, and where the document stands (`save` / `act` results).
 */
function DocumentEditor({ collection }: { collection: Collection }) {
  const auth = useCmsAuth()
  const { ai } = auth
  const hasTextAi = Boolean(ai?.text)
  const { collection: collectionName, id } = Route.useParams()
  const {
    doc: loaded,
    store,
    revisions,
    translations,
    references,
    state: loadedState,
    availableActions: loadedActions,
  } = Route.useLoaderData()
  const canPublish = useCan('publish', collectionName, loaded)
  const canDelete = useCan('delete', collectionName, loaded)
  const canWrite = useCan(loaded ? 'update' : 'create', collectionName, loaded)
  const canCreate = useCan('create', collectionName)
  const router = useRouter()

  const prefill = Route.useSearch()

  // ── Headless editor store ──────────────────────────────────────────────────
  // Created once per mount (via useState initializer) so moving between
  // documents (which remounts via the EditorRoute key) always resets state.
  const [ed] = useState(() => {
    const normalize = (d: Doc): Doc => ({ ...emptyDoc(collection), ...d })
    const initialDoc: Doc = (() => {
      if (loaded) return normalize(loaded)
      const seed: Doc = {}
      if (prefill.locale) seed.locale = prefill.locale
      if (prefill.translationOf) seed.translationOf = prefill.translationOf
      return normalize(seed)
    })()
    const ref = { collection: collectionName, id }

    const load = async (): Promise<DocEditorSnapshot> => {
      const [fresh, meta] = await Promise.all([
        getDocument({ data: ref }),
        getDocEditorMeta({ data: ref }),
      ])
      return {
        doc: (fresh.doc ?? {}) as Doc,
        state: meta.state,
        availableActions: meta.availableActions,
      }
    }

    return createDocEditorStore({
      initialDoc,
      ...(loadedState
        ? { state: loadedState, availableActions: loadedActions }
        : {}),
      normalize,
      transport: {
        // `save` merges the patch onto the writer's working copy.
        save: (args) =>
          save({
            data: {
              ...ref,
              doc: args.patch,
              expectedRevision: args.expectedRevision,
              expectedPendingVersion: args.expectedPendingVersion,
              publish: args.publish,
            },
          }),
        act: (args) => act({ data: { ...ref, ...args } }),
        load,
      },
      onSettled: () => router.invalidate(),
    })
  })

  // ── Reactive state reads ───────────────────────────────────────────────────
  const doc = useStore(ed.store, (s) => s.doc)
  const baseline = useStore(ed.store, (s) => s.baseline)
  const busy = useStore(ed.store, (s) => s.busy)
  const status = useStore(ed.store, (s) => s.status)
  const writeState = useStore(ed.store, (s) => s.writeState)
  const actions = useStore(ed.store, (s) => s.availableActions)
  // Map 'idle' → false to match the original `saved` variable semantics.
  const saved: false | 'saved' | 'staged' | 'draft' =
    status === 'idle' ? false : status
  const errState = useStore(ed.store, (s) => s.error)

  // Classify the error, preserving per-action fallback messages. The store
  // keeps a `fallbackKey` for actions that need a message other than
  // 'editor.saveFailed' (agent.failed, editor.discardFailed,
  // editor.previewLinkFailed, editor.deleteFailed, editor.restoreFailed).
  const error = errState
    ? {
        ...editorError(
          errState.cause,
          errState.fallbackKey
            ? adminT(errState.fallbackKey as Parameters<typeof adminT>[0])
            : adminT('editor.saveFailed'),
        ),
        publish: errState.publish,
        fromAction: errState.action !== undefined,
      }
    : null

  const form = useDocForm<SaveMeta>({
    collection: collectionName,
    value: doc,
    baseline,
    onChange: (next) => ed.change(next),
    onSubmit: (patch, { meta }) =>
      ed.save({ publish: meta?.publish, overwrite: meta?.overwrite, patch }),
  })

  const dirty = canWrite && form.dirty
  const working = busy || form.submitting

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

  const [instruction, setInstruction] = useState('')
  const [proposed, setProposed] = useState<Doc | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [previewShared, setPreviewShared] = useState(false)
  /** The last save stopped at the form's own checks. */
  const [blocked, setBlocked] = useState(false)
  const invalid = blocked && Object.keys(form.fieldErrors).length > 0

  const offers = (type: string) => actions.some((a) => a.type === type)
  /** Edits to a live document are drafts until explicitly published. */
  const draftMode = offers('draft') && canPublish
  const canSave = canWrite && (offers('edit') || offers('submit'))
  const decisions = actions.filter((a) => !SAVE_ACTIONS.has(a.type))
  const openDraft = writeState?.changeSet?.source === 'draft'
  const revision =
    writeState && writeState.revision > 0
      ? writeState.revision
      : typeof doc._revision === 'number'
        ? doc._revision
        : undefined

  const sitePath = loaded || saved ? safeSitePath(collection, doc, id) : null
  // Field rules see the stored document (the draft on create), as on the server.
  const fieldAccess: FieldAccessContext = { session: auth, doc: loaded ?? doc }

  const set = (name: string, value: JsonValue) => form.setValue(name, value)

  async function onPropose() {
    ed.store.setState((s) => ({ ...s, busy: true, error: null }))
    setProposed(null)
    try {
      const next = await proposeEdit({
        data: { collection: collectionName, id, instruction, current: doc },
      })
      setProposed(next)
    } catch (e) {
      ed.store.setState((s) => ({
        ...s,
        error: { cause: e, fallbackKey: 'agent.failed' },
      }))
    } finally {
      ed.store.setState((s) => ({ ...s, busy: false }))
    }
  }

  /** Every save goes through the form, so its validators gate it. */
  async function onSave(meta: SaveMeta = {}) {
    const saved = await form.submit(meta)
    setBlocked(!saved && !form.form.state.isFieldsValid)
  }

  async function onReloadLatest() {
    await ed.reloadLatest()
  }

  // Ctrl/⌘+S never publishes a live document: it saves a draft.
  saveShortcut.current = () => {
    if (canSave && !working)
      void onSave({ publish: draftMode ? false : undefined })
  }

  async function onAct(action: string) {
    const result = await ed.act(action)
    if (!result) {
      if (action === 'discard') {
        ed.store.setState((s) => ({
          ...s,
          error: s.error
            ? { ...s.error, fallbackKey: 'editor.discardFailed' }
            : null,
        }))
      }
      return
    }
    if (result.doc === null) {
      leaving.current = true
      await router.navigate({ to: adminPath('/content') })
    }
  }

  async function onSharePreview() {
    ed.store.setState((s) => ({ ...s, busy: true, error: null }))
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
      ed.store.setState((s) => ({
        ...s,
        error: { cause: e, fallbackKey: 'editor.previewLinkFailed' },
      }))
    } finally {
      ed.store.setState((s) => ({ ...s, busy: false }))
    }
  }

  async function onDelete() {
    ed.store.setState((s) => ({ ...s, busy: true, error: null }))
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
      ed.store.setState((s) => ({
        ...s,
        error: { cause: e, fallbackKey: 'editor.deleteFailed' },
      }))
      setConfirmingDelete(false)
    } finally {
      ed.store.setState((s) => ({ ...s, busy: false }))
    }
  }

  async function onRestoreRevision(revisionId: string) {
    ed.store.setState((s) => ({ ...s, busy: true, error: null }))
    try {
      await restoreDocRevision({
        data: { collection: collectionName, id, revisionId },
      })
    } catch (e) {
      ed.store.setState((s) => ({
        ...s,
        busy: false,
        error: { cause: e, fallbackKey: 'editor.restoreFailed' },
      }))
      return
    }
    await ed.reloadLatest()
    if (!ed.getState().error)
      ed.store.setState((s) => ({ ...s, status: 'saved' }))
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
  const changedFields = proposed
    ? collection.fields
        .map((f) => f.name)
        .filter(
          (name) =>
            JSON.stringify(proposed[name]) !== JSON.stringify(doc[name]),
        )
    : undefined

  return (
    <AdminShell>
      <div className="grid grid-cols-[1fr_20rem] gap-8">
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">
              <Link
                to={adminPath('/content')}
                className="text-neutral-500 hover:underline"
              >
                {collection.label}
              </Link>{' '}
              / {id}
              {revision !== undefined && (
                <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-normal text-neutral-600">
                  v{revision}
                </span>
              )}
              {writeState && (
                <span
                  data-testid="editor-state"
                  title={
                    openDraft && writeState.published
                      ? adminT('editor.draftBadge')
                      : undefined
                  }
                  className={`ml-2 rounded px-1.5 py-0.5 text-xs font-normal ${
                    writeState.changeSet
                      ? 'bg-amber-100 text-amber-800'
                      : writeState.published
                        ? 'bg-green-100 text-green-800'
                        : 'bg-neutral-100 text-neutral-600'
                  }`}
                >
                  {writeState.label}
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
                  disabled={working}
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
                      disabled={working}
                      className="rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
                    >
                      {adminT('editor.confirm')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      disabled={working}
                      className="rounded bg-white px-2 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-50"
                    >
                      {adminT('editor.cancel')}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={working}
                    className="rounded-md px-3 py-1.5 text-sm font-medium text-red-600 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-40"
                  >
                    {adminT('editor.delete')}
                  </button>
                ))}
              {decisions.map((action) => (
                <button
                  key={action.type}
                  type="button"
                  data-action={action.type}
                  onClick={() => void onAct(action.type)}
                  disabled={working}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-40 ${
                    TONE_CLASSES[action.tone ?? 'default']
                  }`}
                >
                  {action.label}
                </button>
              ))}
              {canSave && draftMode && (
                <button
                  type="button"
                  onClick={() => void onSave({ publish: false })}
                  disabled={working}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-800 ring-1 ring-neutral-300 hover:bg-neutral-50 disabled:opacity-40"
                >
                  {saved === 'draft'
                    ? adminT('editor.draftSaved')
                    : adminT('editor.saveDraft')}
                </button>
              )}
              {canSave && (
                <button
                  type="button"
                  title={adminT('editor.saveShortcut')}
                  onClick={() =>
                    void onSave({ publish: draftMode ? true : undefined })
                  }
                  disabled={working}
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
                        : offers('edit')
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
                      disabled={working}
                      onClick={() => void onReloadLatest()}
                      className="rounded-md bg-white px-3 py-1 text-xs font-medium ring-1 ring-red-200 hover:bg-red-100 disabled:opacity-40"
                    >
                      {adminT('editor.reloadLatest')}
                    </button>
                    {!error.fromAction && (
                      <button
                        type="button"
                        disabled={working}
                        onClick={() =>
                          void onSave({
                            publish: error.publish,
                            overwrite: true,
                          })
                        }
                        className="rounded-md bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
                      >
                        {adminT('editor.overwrite')}
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => ed.clearError()}
                  className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                >
                  {adminT('editor.dismiss')}
                </button>
              </div>
            </div>
          )}
          {!error && invalid && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {adminT('editor.fieldErrors')}
            </div>
          )}
          <DocForm
            form={form}
            access={fieldAccess}
            disabled={!canWrite}
            errors={error?.fieldErrors}
            changedFields={changedFields}
            store={store}
          />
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
                disabled={working || instruction.trim() === ''}
                className="mt-2 w-full rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {busy ? adminT('editor.thinking') : adminT('editor.propose')}
              </button>
            </div>
          )}

          {hasTextAi && proposed && (
            <Diff
              collection={collectionName}
              current={doc}
              proposed={proposed}
              onApprove={() => {
                ed.change(proposed)
                setProposed(null)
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
                collection={collectionName}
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
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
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
                    <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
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
                      <div className="text-[10px] text-neutral-500">
                        {new Date(r.createdAt).toLocaleString()}
                      </div>
                    </div>
                    {r.revision !== revision && canPublish && (
                      <button
                        type="button"
                        disabled={working}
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
