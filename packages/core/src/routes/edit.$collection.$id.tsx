import { useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import {
  blockTypeMap,
  blockTypes,
  collections,
  emptyBlock,
  emptyDoc,
} from '../schema'
import { listDocs, proposeEdit, saveDoc } from '../server/api'
import { aiImage, uploadImage } from '../server/images'
import { MediaImg } from '../lib/media-img'
import { AdminShell } from '../components/admin-shell'
import { MarkdownEditor } from '../components/markdown-editor'
import type { Block, Collection, Doc, Field, JsonValue } from '../schema'

export const Route = createFileRoute('/edit/$collection/$id')({
  loader: async ({ params }) => {
    const store = await listDocs()
    const collection = collections()[params.collection]
    const doc = store[params.collection]?.[params.id]
    return { doc, hasCollection: Boolean(collection) }
  },
  component: Editor,
})

function Editor() {
  const { collection: collectionName, id } = Route.useParams()
  const { doc: loaded, hasCollection } = Route.useLoaderData()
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
      router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.')
    } finally {
      setBusy(false)
    }
  }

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
              <button
                onClick={onSave}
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
              changed={
                proposed != null && proposed[field.name] !== doc[field.name]
              }
              onChange={(v) => set(field.name, v)}
            />
          ))}
        </div>

        <aside className="space-y-3">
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
              onClick={onPropose}
              disabled={busy || instruction.trim() === ''}
              className="mt-2 w-full rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            >
              {busy ? 'Thinking…' : 'Propose changes'}
            </button>
            {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
          </div>

          {proposed && (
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
        </aside>
      </div>
    </AdminShell>
  )
}

function FieldInput({
  field,
  value,
  changed,
  onChange,
}: {
  field: Field
  value: JsonValue
  changed: boolean
  onChange: (v: JsonValue) => void
}) {
  const ring = changed
    ? 'border-indigo-400 ring-1 ring-indigo-200'
    : 'border-neutral-300'

  if (field.type === 'blocks') {
    return (
      <div className="block">
        <span className="mb-1 block text-sm font-medium text-neutral-700">
          {field.label}
        </span>
        <BlockEditor
          value={Array.isArray(value) ? (value as Array<Block>) : []}
          onChange={onChange}
        />
      </div>
    )
  }

  if (field.type === 'image') {
    return (
      <div className="block">
        <span className="mb-1 block text-sm font-medium text-neutral-700">
          {field.label}
        </span>
        <ImageField value={String(value ?? '')} onChange={(v) => onChange(v)} />
      </div>
    )
  }

  if (field.type === 'textarea') {
    const isShortExcerpt =
      field.name === 'excerpt' || field.name === 'description'
    return (
      <div className="block">
        <span className="mb-1 block text-sm font-medium text-neutral-700">
          {field.label}
        </span>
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

  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-neutral-700">
        {field.label}
      </span>
      {field.type === 'boolean' ? (
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4"
        />
      ) : (
        <input
          type={field.type === 'number' ? 'number' : 'text'}
          value={
            field.type === 'number' ? Number(value ?? 0) : String(value ?? '')
          }
          onChange={(e) =>
            onChange(
              field.type === 'number' ? Number(e.target.value) : e.target.value,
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
  onChange,
}: {
  value: Array<Block>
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
  onChange,
  onRemove,
  onMove,
}: {
  block: Block
  index: number
  count: number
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
  const fileRef = useRef<HTMLInputElement>(null)
  const [instruction, setInstruction] = useState('')
  const [proposed, setProposed] = useState<string | null>(null)
  const [busy, setBusy] = useState<null | 'upload' | 'ai'>(null)
  const [error, setError] = useState<string | null>(null)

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
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy !== null}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            >
              {busy === 'upload' ? 'Uploading…' : 'Upload'}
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
              onClick={onAi}
              disabled={busy !== null || instruction.trim() === ''}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            >
              {busy === 'ai' ? 'Generating…' : editing ? 'Edit' : 'Generate'}
            </button>
          </div>
          <p className="text-[11px] text-neutral-400">
            AI images use Google Gemini (“Nano Banana”) via TanStack AI.
          </p>
        </div>
      </div>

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
