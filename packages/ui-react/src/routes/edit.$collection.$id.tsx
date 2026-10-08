import { useEffect, useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import {
  blockTypeMap,
  blockTypes,
  collections,
  emptyBlock,
  emptyDoc,
  normalizeFieldOptions,
} from '@tanstack/cms-core'
import * as api from '@tanstack/cms-api/start'
import {
  getDocEditorMeta,
  listDocs,
  proposeEdit,
  restoreDocRevision,
  saveDoc,
} from '@tanstack/cms-api/start'
import {
  aiImage,
  deleteUploadedMedia,
  listUploadedMedia,
  uploadImage,
} from '@tanstack/cms-api'
import { MediaImg } from '../lib/media-img'
import { useCmsAuth } from '../lib/auth'
import { AdminShell } from '../components/admin-shell'
import { MarkdownEditor } from '../components/markdown-editor'
import type { MediaItem } from '@tanstack/cms-api'
import type {
  Block,
  Collection,
  Doc,
  Field,
  JsonValue,
} from '@tanstack/cms-core'

export const Route = createFileRoute('/edit/$collection/$id')({
  loader: async ({ params }) => {
    const [store, meta] = await Promise.all([
      listDocs(),
      getDocEditorMeta({
        data: { collection: params.collection, id: params.id },
      }),
    ])
    const collection = collections()[params.collection]
    const doc = store[params.collection]?.[params.id]
    return {
      doc,
      store,
      revisions: meta.revisions,
      translations: meta.translations,
      hasCollection: Boolean(collection),
    }
  },
  component: Editor,
})

function Editor() {
  const { ai } = useCmsAuth()
  const hasTextAi = Boolean(ai?.text)
  const { collection: collectionName, id } = Route.useParams()
  const {
    doc: loaded,
    store,
    revisions,
    translations,
    hasCollection,
  } = Route.useLoaderData()
  const router = useRouter()
  const collection = collections()[collectionName]

  const [doc, setDoc] = useState<Doc>(
    collection ? { ...emptyDoc(collection), ...loaded } : {},
  )
  const [instruction, setInstruction] = useState('')
  const [proposed, setProposed] = useState<Doc | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  if (!hasCollection || !collection) {
    return (
      <AdminShell>
        <p className="text-red-600">Unknown collection: {collectionName}</p>
      </AdminShell>
    )
  }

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
      setError(e instanceof Error ? e.message : 'The agent failed.')
    } finally {
      setBusy(false)
    }
  }

  async function onSave() {
    setBusy(true)
    setError(null)
    try {
      await saveDoc({ data: { collection: collectionName, id, doc } })
      setSaved(true)
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.')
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
        throw new Error('Delete operation is not available.')
      }
      await deleteDocFn({ data: { collection: collectionName, id } })
      await router.invalidate()
      await router.navigate({ to: '/content' })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed.')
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
      setDoc(res.doc as Doc)
      setSaved(true)
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Restore failed.')
    } finally {
      setBusy(false)
    }
  }

  const publishAt = typeof doc.publishAt === 'string' ? doc.publishAt : ''
  const locale = typeof doc.locale === 'string' ? doc.locale : 'en'
  const translationOf =
    typeof doc.translationOf === 'string' ? doc.translationOf : ''
  const hasExplicitPublishedField = collection.fields.some(
    (f) => f.name === 'published' && f.type === 'boolean',
  )

  return (
    <AdminShell>
      <div className="grid grid-cols-[1fr_20rem] gap-8">
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">
              <Link to="/content" className="text-neutral-400 hover:underline">
                {collection.label}
              </Link>{' '}
              / {id}
              {typeof doc._revision === 'number' && (
                <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-normal text-neutral-500">
                  v{doc._revision}
                </span>
              )}
            </h2>
            <div className="flex items-center gap-2">
              {collectionName === 'page' && (
                <Link
                  to="/p/$id"
                  params={{ id }}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-indigo-600 ring-1 ring-indigo-200 hover:bg-indigo-50"
                >
                  View page ↗
                </Link>
              )}
              {collectionName === 'post' && (
                <Link
                  to="/post/$id"
                  params={{ id }}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-indigo-600 ring-1 ring-indigo-200 hover:bg-indigo-50"
                >
                  View post ↗
                </Link>
              )}
              {Boolean(loaded || saved) &&
                !collection.isSingleton &&
                (confirmingDelete ? (
                  <div className="flex items-center gap-1.5 rounded-md bg-red-50 px-2.5 py-1 ring-1 ring-red-200">
                    <span className="text-xs font-medium text-red-800">
                      Delete document?
                    </span>
                    <button
                      type="button"
                      onClick={() => void onDelete()}
                      disabled={busy}
                      className="rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      disabled={busy}
                      className="rounded bg-white px-2 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-50"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={busy}
                    className="rounded-md px-3 py-1.5 text-sm font-medium text-red-600 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-40"
                  >
                    Delete
                  </button>
                ))}
              <button
                onClick={() => void onSave()}
                disabled={busy}
                className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {saved ? 'Saved ✓' : 'Save'}
              </button>
            </div>
          </div>

          {collection.fields.map((field) => (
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
              onChange={(v) => set(field.name, v)}
            />
          ))}
        </div>

        <aside className="space-y-3">
          {hasTextAi && (
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold">Editing agent</h3>
              <textarea
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="e.g. Rewrite the body to be warmer and add a call to action."
                rows={4}
                className="w-full resize-none rounded-md border border-neutral-300 p-2 text-sm"
              />
              <button
                onClick={() => void onPropose()}
                disabled={busy || instruction.trim() === ''}
                className="mt-2 w-full rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {busy ? 'Thinking…' : 'Propose changes'}
              </button>
              {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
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

          <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-semibold">Publishing &amp; schedule</h3>
            {!hasExplicitPublishedField && (
              <label className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs cursor-pointer">
                <div>
                  <span className="block font-medium text-neutral-800">
                    Published
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    {doc.published
                      ? 'Visible as published content'
                      : 'Saved as draft'}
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
                Scheduled publish (ISO / local)
              </span>
              <div className="flex gap-1.5">
                <input
                  type="datetime-local"
                  value={publishAt ? publishAt.slice(0, 16) : ''}
                  onChange={(e) => {
                    const val = e.target.value
                    set('publishAt', val ? new Date(val).toISOString() : '')
                  }}
                  className="flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                />
                {publishAt && (
                  <button
                    type="button"
                    onClick={() => set('publishAt', '')}
                    className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
                  >
                    Clear
                  </button>
                )}
              </div>
            </label>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="block">
                <span className="mb-1 block font-medium text-neutral-600">
                  Locale
                </span>
                <select
                  value={locale}
                  onChange={(e) => set('locale', e.target.value)}
                  className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="en">en (English)</option>
                  <option value="es">es (Español)</option>
                  <option value="fr">fr (Français)</option>
                  <option value="de">de (Deutsch)</option>
                  <option value="ja">ja (日本語)</option>
                  <option value="pt">pt (Português)</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block font-medium text-neutral-600">
                  Translation of
                </span>
                <input
                  type="text"
                  value={translationOf}
                  onChange={(e) => set('translationOf', e.target.value)}
                  placeholder="canonical id"
                  className="w-full rounded-md border border-neutral-300 px-2 py-1 text-xs"
                />
              </label>
            </div>

            {translations.length > 1 && (
              <div className="pt-1 text-xs">
                <div className="mb-1 font-medium text-neutral-600">
                  Locale variants
                </div>
                <ul className="space-y-1">
                  {translations.map((t) => (
                    <li
                      key={t.id}
                      className="flex items-center justify-between"
                    >
                      <Link
                        to="/edit/$collection/$id"
                        params={{ collection: collectionName, id: t.id }}
                        className="text-indigo-600 hover:underline"
                      >
                        [{t.locale}] {t.title}
                      </Link>
                      {t.isCanonical && (
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-500">
                          canonical
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {revisions.length > 0 && (
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold">
                Revisions ({revisions.length})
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
                    {r.revision !== doc._revision && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onRestoreRevision(r.id)}
                        className="rounded border border-neutral-300 px-2 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
                      >
                        Restore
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

function FieldHeader({ field }: { field: Field }) {
  const required = (field as { required?: boolean }).required
  const description = (field as { description?: string }).description
  return (
    <div className="mb-1">
      <span className="block text-sm font-medium text-neutral-700">
        {field.label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </span>
      {description && <p className="text-xs text-neutral-500">{description}</p>}
    </div>
  )
}

function JsonFieldInput({
  value,
  ring,
  onChange,
}: {
  value: JsonValue
  ring: string
  onChange: (v: JsonValue) => void
}) {
  const formatJsonValue = (val: JsonValue): string => {
    if (val === undefined || val === null || val === '') return ''
    if (typeof val === 'string') {
      try {
        return JSON.stringify(JSON.parse(val), null, 2)
      } catch {
        return val
      }
    }
    return JSON.stringify(val, null, 2)
  }

  const [text, setText] = useState<string>(() => formatJsonValue(value))
  const [jsonError, setJsonError] = useState<string | null>(null)
  const lastCommittedRef = useRef<string>(JSON.stringify(value))

  useEffect(() => {
    const serialized = JSON.stringify(value)
    if (serialized !== lastCommittedRef.current) {
      lastCommittedRef.current = serialized
      setText(formatJsonValue(value))
      setJsonError(null)
    }
  }, [value])

  const handleChange = (nextText: string) => {
    setText(nextText)
    if (nextText.trim() === '') {
      setJsonError(null)
      lastCommittedRef.current = JSON.stringify({})
      onChange({})
      return
    }
    try {
      const parsed = JSON.parse(nextText) as JsonValue
      setJsonError(null)
      lastCommittedRef.current = JSON.stringify(parsed)
      onChange(parsed)
    } catch (e) {
      setJsonError(e instanceof Error ? e.message : 'Invalid JSON syntax.')
    }
  }

  const handleBlur = () => {
    if (!jsonError && text.trim() !== '') {
      try {
        const parsed = JSON.parse(text)
        setText(JSON.stringify(parsed, null, 2))
      } catch {
        // leave as-is if invalid
      }
    }
  }

  return (
    <div className="space-y-1">
      <textarea
        rows={6}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        placeholder="{}"
        className={`w-full rounded-md border bg-neutral-50 p-2.5 font-mono text-xs ${
          jsonError ? 'border-red-400 ring-1 ring-red-200' : ring
        }`}
      />
      {jsonError && (
        <p className="text-xs text-red-600">Invalid JSON: {jsonError}</p>
      )}
    </div>
  )
}

function FieldInput({
  field,
  value,
  store,
  changed,
  onChange,
}: {
  field: Field
  value: JsonValue
  store?: Record<string, Record<string, Doc>>
  changed: boolean
  onChange: (v: JsonValue) => void
}) {
  const ring = changed
    ? 'border-indigo-400 ring-1 ring-indigo-200'
    : 'border-neutral-300'

  const fieldType = field.type as string

  if (fieldType === 'blocks') {
    return (
      <div className="block">
        <FieldHeader field={field} />
        <BlockEditor
          value={Array.isArray(value) ? (value as Array<Block>) : []}
          store={store}
          onChange={onChange}
        />
      </div>
    )
  }

  if (fieldType === 'image') {
    return (
      <div className="block">
        <FieldHeader field={field} />
        <ImageField value={String(value ?? '')} onChange={(v) => onChange(v)} />
      </div>
    )
  }

  if (fieldType === 'textarea' || fieldType === 'markdown') {
    const isShortExcerpt =
      fieldType !== 'markdown' &&
      (field.name === 'excerpt' || field.name === 'description')
    return (
      <div className="block">
        <FieldHeader field={field} />
        <MarkdownEditor
          value={String(value ?? '')}
          onChange={(v) => onChange(v)}
          label={field.label}
          fieldName={field.name}
          rows={isShortExcerpt ? 4 : 10}
          defaultMode={isShortExcerpt ? 'write' : 'split'}
          changed={changed}
        />
      </div>
    )
  }

  if (fieldType === 'json') {
    return (
      <div className="block">
        <FieldHeader field={field} />
        <JsonFieldInput value={value} ring={ring} onChange={onChange} />
      </div>
    )
  }

  if (fieldType === 'select') {
    const opts = normalizeFieldOptions(field.options)
    return (
      <label className="block">
        <FieldHeader field={field} />
        <select
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded-md border bg-white p-2 ${ring}`}
        >
          <option value="">— Select —</option>
          {opts.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
    )
  }

  if (fieldType === 'multiselect') {
    const opts = normalizeFieldOptions(field.options)
    const selected = Array.isArray(value) ? value.map(String) : []
    const toggle = (item: string) => {
      if (selected.includes(item)) {
        onChange(selected.filter((x) => x !== item))
      } else {
        onChange([...selected, item])
      }
    }
    return (
      <div className="block">
        <FieldHeader field={field} />
        <div
          className={`flex flex-wrap gap-2 rounded-md border bg-white p-2.5 ${ring}`}
        >
          {opts.map((opt) => {
            const active = selected.includes(opt.value)
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggle(opt.value)}
                className={
                  active
                    ? 'rounded-full bg-indigo-600 px-3 py-1 text-xs font-medium text-white'
                    : 'rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-200'
                }
              >
                {opt.label}
              </button>
            )
          })}
          {opts.length === 0 && (
            <input
              type="text"
              value={selected.join(', ')}
              placeholder="Comma-separated tags…"
              onChange={(e) =>
                onChange(
                  e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                )
              }
              className="w-full text-sm outline-none"
            />
          )}
        </div>
      </div>
    )
  }

  if (fieldType === 'relation') {
    const targetColName = field.collection ?? ''
    const targetCol = collections()[targetColName]
    const targetDocs = store?.[targetColName] ?? {}
    const entries = Object.entries(targetDocs).map(([docId, d]) => ({
      id: docId,
      label: String(targetCol ? (d[targetCol.titleField] ?? docId) : docId),
    }))

    if (field.many) {
      const selected = Array.isArray(value) ? value.map(String) : []
      const toggle = (docId: string) => {
        if (selected.includes(docId)) {
          onChange(selected.filter((x) => x !== docId))
        } else {
          onChange([...selected, docId])
        }
      }
      return (
        <div className="block">
          <FieldHeader field={field} />
          <div
            className={`flex flex-wrap gap-2 rounded-md border bg-white p-2.5 ${ring}`}
          >
            {entries.map((entry) => {
              const active = selected.includes(entry.id)
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => toggle(entry.id)}
                  className={
                    active
                      ? 'rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white'
                      : 'rounded-md bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-200'
                  }
                >
                  {entry.label}
                </button>
              )
            })}
            {entries.length === 0 && (
              <span className="text-xs text-neutral-400">
                No {targetCol?.label ?? targetColName} documents available
              </span>
            )}
          </div>
        </div>
      )
    }

    return (
      <label className="block">
        <FieldHeader field={field} />
        <select
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded-md border bg-white p-2 ${ring}`}
        >
          <option value="">— None —</option>
          {entries.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label} ({entry.id})
            </option>
          ))}
        </select>
      </label>
    )
  }

  if (fieldType === 'date' || fieldType === 'datetime') {
    const strVal = String(value ?? '')
    const inputVal =
      fieldType === 'datetime' ? strVal.slice(0, 16) : strVal.slice(0, 10)
    return (
      <label className="block">
        <FieldHeader field={field} />
        <input
          type={fieldType === 'datetime' ? 'datetime-local' : 'date'}
          value={inputVal}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded-md border p-2 ${ring}`}
        />
      </label>
    )
  }

  return (
    <label className="block">
      <FieldHeader field={field} />
      {fieldType === 'boolean' ? (
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4"
        />
      ) : (
        <input
          type={fieldType === 'number' ? 'number' : 'text'}
          value={
            fieldType === 'number' ? Number(value ?? 0) : String(value ?? '')
          }
          onChange={(e) =>
            onChange(
              fieldType === 'number' ? Number(e.target.value) : e.target.value,
            )
          }
          className={`w-full rounded-md border p-2 ${ring}`}
        />
      )}
    </label>
  )
}

function BlockEditor({
  value,
  store,
  onChange,
}: {
  value: Array<Block>
  store?: Record<string, Record<string, Doc>>
  onChange: (v: Array<Block>) => void
}) {
  const [adding, setAdding] = useState(false)
  const update = (i: number, block: Block) =>
    onChange(value.map((b, idx) => (idx === i ? block : b)))
  const remove = (i: number) => onChange(value.filter((_, idx) => idx !== i))
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= value.length) return
    const next = [...value]
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  const add = (type: string) => {
    onChange([...value, emptyBlock(type)])
    setAdding(false)
  }
  return (
    <div className="space-y-3">
      {value.length === 0 && (
        <p className="rounded-md border border-dashed border-neutral-300 px-3 py-6 text-center text-xs text-neutral-400">
          No blocks yet. Add one below.
        </p>
      )}
      {value.map((block, i) => (
        <BlockCard
          key={i}
          block={block}
          index={i}
          count={value.length}
          store={store}
          onChange={(b) => update(i, b)}
          onRemove={() => remove(i)}
          onMove={(d) => move(i, d)}
        />
      ))}
      <div>
        <button
          type="button"
          onClick={() => setAdding((a) => !a)}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
        >
          + Add block
        </button>
        {adding && (
          <div className="mt-1 flex flex-wrap gap-1">
            {blockTypes().map((bt) => (
              <button
                key={bt.type}
                type="button"
                onClick={() => add(bt.type)}
                className="rounded-md bg-neutral-100 px-2.5 py-1 text-xs hover:bg-neutral-200"
              >
                {bt.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function BlockCard({
  block,
  index,
  count,
  store,
  onChange,
  onRemove,
  onMove,
}: {
  block: Block
  index: number
  count: number
  store?: Record<string, Record<string, Doc>>
  onChange: (b: Block) => void
  onRemove: () => void
  onMove: (dir: -1 | 1) => void
}) {
  const bt = blockTypeMap()[block._type]
  return (
    <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="rounded bg-neutral-200 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-neutral-600">
          {bt?.label ?? block._type}
        </span>
        <div className="flex gap-1 text-neutral-400">
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={index === 0}
            className="px-1 disabled:opacity-30"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={index === count - 1}
            className="px-1 disabled:opacity-30"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="px-1 hover:text-red-600"
          >
            ✕
          </button>
        </div>
      </div>
      <div className="space-y-3">
        {bt?.fields.map((f) => (
          <FieldInput
            key={f.name}
            field={f}
            value={block[f.name]}
            store={store}
            changed={false}
            onChange={(v) => onChange({ ...block, [f.name]: v })}
          />
        ))}
      </div>
    </div>
  )
}

function ImageField({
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

  async function toggleLibrary() {
    if (showLibrary) {
      setShowLibrary(false)
      return
    }
    setShowLibrary(true)
    setLibraryBusy(true)
    try {
      const items = await listUploadedMedia()
      setLibraryItems(items)
    } catch {
      setLibraryItems([])
    } finally {
      setLibraryBusy(false)
    }
  }

  async function handleDeleteMedia(urlOrId: string) {
    setLibraryBusy(true)
    try {
      await deleteUploadedMedia({ data: { urlOrId } })
      const items = await listUploadedMedia()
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
      const { url } = await uploadImage({ data: { dataUrl } })
      onChange(url)
      setProposed(null)
      if (showLibrary) {
        const items = await listUploadedMedia()
        setLibraryItems(items)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.')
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
      setError(e instanceof Error ? e.message : 'Image AI failed.')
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
            <MediaImg src={value} className="h-full w-full object-cover" />
          ) : (
            'no image'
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
              {busy === 'upload' ? 'Uploading…' : 'Upload'}
            </button>
            <button
              type="button"
              onClick={() => void toggleLibrary()}
              className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
            >
              {showLibrary ? 'Hide library' : 'Media library'}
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
                Remove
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
          {hasImageAi && (
            <>
              <div className="flex gap-2">
                <input
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder={
                    editing
                      ? 'Edit with AI, e.g. "make it sunset, add fog"'
                      : 'Generate with AI, e.g. "a cozy homelab server rack"'
                  }
                  className="flex-1 rounded-md border border-neutral-300 px-2 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void onAi()}
                  disabled={busy !== null || instruction.trim() === ''}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                >
                  {busy === 'ai'
                    ? 'Generating…'
                    : editing
                      ? 'Edit'
                      : 'Generate'}
                </button>
              </div>
              <p className="text-[11px] text-neutral-400">
                AI images use Google Gemini (“Nano Banana”) via TanStack AI.
              </p>
            </>
          )}
        </div>
      </div>

      {showLibrary && (
        <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-neutral-700">
            <span>Uploaded media ({libraryItems.length})</span>
            {libraryBusy && <span className="text-neutral-400">Loading…</span>}
          </div>
          {libraryItems.length === 0 ? (
            <p className="text-xs text-neutral-400">
              No uploaded media files yet.
            </p>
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
                    >
                      <MediaImg
                        src={item.url}
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMedia(item.url)}
                      disabled={libraryBusy}
                      className="absolute top-1 right-1 hidden rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white group-hover:block hover:bg-red-600"
                      title="Delete file"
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
            Proposed image — approve to use it
          </p>
          <div className="flex items-center gap-4">
            <MediaImg
              src={proposed}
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
                Approve
              </button>
              <button
                type="button"
                onClick={() => setProposed(null)}
                className="rounded-md bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Diff({
  collection,
  current,
  proposed,
  onApprove,
  onReject,
}: {
  collection: Collection
  current: Doc
  proposed: Doc
  onApprove: () => void
  onReject: () => void
}) {
  const changes = collection.fields.filter(
    (f) => JSON.stringify(proposed[f.name]) !== JSON.stringify(current[f.name]),
  )
  const scalar = (v: unknown) =>
    v === '' || v == null
      ? '∅'
      : Array.isArray(v)
        ? v.length === 0
          ? '∅'
          : v.join(', ')
        : typeof v === 'object'
          ? '(updated)'
          : String(v)
  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4">
      <h3 className="mb-2 text-sm font-semibold text-indigo-900">
        Proposed changes
      </h3>
      {changes.length === 0 ? (
        <p className="text-xs text-indigo-700">
          The agent did not change anything.
        </p>
      ) : (
        <ul className="space-y-2 text-xs">
          {changes.map((f) => (
            <li key={f.name}>
              <div className="font-medium text-indigo-900">{f.label}</div>
              {f.type === 'blocks' || f.type === 'image' ? (
                <div className="text-green-700">(updated)</div>
              ) : (
                <>
                  <div className="text-red-700 line-through">
                    {scalar(current[f.name])}
                  </div>
                  <div className="text-green-700">
                    {scalar(proposed[f.name])}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        <button
          onClick={onApprove}
          disabled={changes.length === 0}
          className="flex-1 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          Approve
        </button>
        <button
          onClick={onReject}
          className="flex-1 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300"
        >
          Reject
        </button>
      </div>
    </div>
  )
}
