import { useRef, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { collections, emptyDoc } from '@/collections'
import { listDocs, proposeEdit, saveDoc } from '@/server/api'
import { aiImage, uploadImage } from '@/server/images'
import { MediaImg } from '@/lib/media-img'
import type { Collection, Doc, Field } from '@/collections'

export const Route = createFileRoute('/edit/$collection/$id')({
  loader: async ({ params }) => {
    const store = await listDocs()
    const collection = collections[params.collection]
    const doc = store[params.collection]?.[params.id]
    return { doc, hasCollection: Boolean(collection) }
  },
  component: Editor,
})

function Editor() {
  const { collection: collectionName, id } = Route.useParams()
  const { doc: loaded, hasCollection } = Route.useLoaderData()
  const router = useRouter()
  const collection = collections[collectionName]

  const [doc, setDoc] = useState<Doc>(
    collection ? { ...emptyDoc(collection), ...loaded } : {},
  )
  const [instruction, setInstruction] = useState('')
  const [proposed, setProposed] = useState<Doc | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  if (!hasCollection || !collection) {
    return <p className="text-red-600">Unknown collection: {collectionName}</p>
  }

  const set = (name: string, value: string | number | boolean) => {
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
    <div className="grid grid-cols-[1fr_20rem] gap-8">
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">
            <Link to="/" className="text-neutral-400 hover:underline">
              {collection.label}
            </Link>{' '}
            / {id}
          </h2>
          <button
            onClick={onSave}
            disabled={busy}
            className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            {saved ? 'Saved ✓' : 'Save'}
          </button>
        </div>

        {collection.fields.map((field) => (
          <FieldInput
            key={field.name}
            field={field}
            value={doc[field.name]}
            changed={proposed != null && proposed[field.name] !== doc[field.name]}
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
  )
}

function FieldInput({
  field,
  value,
  changed,
  onChange,
}: {
  field: Field
  value: Doc[string]
  changed: boolean
  onChange: (v: string | number | boolean) => void
}) {
  const ring = changed ? 'border-indigo-400 ring-1 ring-indigo-200' : 'border-neutral-300'

  if (field.type === 'image') {
    return (
      <div className="block">
        <span className="mb-1 block text-sm font-medium text-neutral-700">
          {field.label}
        </span>
        <ImageField
          value={String(value ?? '')}
          onChange={(v) => onChange(v)}
        />
      </div>
    )
  }

  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-neutral-700">
        {field.label}
      </span>
      {field.type === 'textarea' ? (
        <textarea
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
          rows={6}
          className={`w-full rounded-md border p-2 ${ring}`}
        />
      ) : field.type === 'boolean' ? (
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4"
        />
      ) : (
        <input
          type={field.type === 'number' ? 'number' : 'text'}
          value={field.type === 'number' ? Number(value ?? 0) : String(value ?? '')}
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
    (f) => proposed[f.name] !== current[f.name],
  )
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
              <div className="text-red-700 line-through">
                {String(current[f.name] || '∅')}
              </div>
              <div className="text-green-700">{String(proposed[f.name] || '∅')}</div>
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
