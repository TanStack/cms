import { useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { editPageBlocks, listDocs, savePageBlocks } from '@/server/api'
import { BlockView } from '@/components/blocks-view'
import type { Block } from '@/collections'

export const Route = createFileRoute('/p/$id')({
  loader: async ({ params }) => {
    const store = await listDocs()
    const doc = store.page?.[params.id]
    return { doc: doc ?? null }
  },
  component: RenderedPage,
})

function RenderedPage() {
  const { id } = Route.useParams()
  const { doc } = Route.useLoaderData()
  const router = useRouter()

  const current = Array.isArray(doc?.blocks) ? (doc!.blocks as Array<Block>) : []
  const [proposed, setProposed] = useState<Array<Block> | null>(null)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState<null | 'edit' | 'save'>(null)
  const [error, setError] = useState<string | null>(null)

  if (!doc) {
    return <p className="text-red-600">No page with id “{id}”.</p>
  }

  const blocks = proposed ?? current
  const isChanged = (i: number) =>
    proposed != null &&
    JSON.stringify(proposed[i]) !== JSON.stringify(current[i])

  async function onEdit() {
    if (!instruction.trim()) return
    setBusy('edit')
    setError(null)
    try {
      const { blocks: next } = await editPageBlocks({
        data: { id, instruction },
      })
      setProposed(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The agent failed.')
    } finally {
      setBusy(null)
    }
  }

  async function onApprove() {
    if (!proposed) return
    setBusy('save')
    try {
      await savePageBlocks({ data: { id, blocks: proposed } })
      setProposed(null)
      setInstruction('')
      await router.invalidate()
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="pb-28">
      <div className="mb-4 flex items-center justify-between text-xs text-neutral-400">
        <span>
          Rendered page · <code>{String(doc.slug ?? `/${id}`)}</code>
          {doc.published ? '' : ' · draft'}
        </span>
        <Link
          to="/edit/$collection/$id"
          params={{ collection: 'page', id }}
          className="hover:underline"
        >
          Open in admin →
        </Link>
      </div>

      <article className="space-y-8">
        {blocks.map((block, i) => (
          <div
            key={i}
            className={
              isChanged(i)
                ? 'rounded-xl ring-2 ring-indigo-400 ring-offset-4'
                : undefined
            }
          >
            <BlockView block={block} />
          </div>
        ))}
        {blocks.length === 0 && (
          <p className="py-16 text-center text-neutral-400">
            This page has no blocks yet. Ask the agent below to build it.
          </p>
        )}
      </article>

      {/* On-page agent bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-neutral-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-6 py-3">
          {proposed ? (
            <>
              <span className="flex-1 text-sm font-medium text-indigo-700">
                Proposed changes shown above — approve to publish.
              </span>
              <button
                onClick={onApprove}
                disabled={busy !== null}
                className="rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                {busy === 'save' ? 'Saving…' : 'Approve & publish'}
              </button>
              <button
                onClick={() => setProposed(null)}
                disabled={busy !== null}
                className="rounded-md px-4 py-2 text-sm font-medium text-neutral-600 ring-1 ring-neutral-300"
              >
                Reject
              </button>
            </>
          ) : (
            <>
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void onEdit()
                }}
                placeholder="Edit this page with AI — e.g. “add a FAQ section and a call to action”"
                className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
              <button
                onClick={onEdit}
                disabled={busy !== null || instruction.trim() === ''}
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                {busy === 'edit' ? 'Editing…' : 'Edit page'}
              </button>
            </>
          )}
        </div>
        {error && (
          <p className="mx-auto max-w-3xl px-6 pb-2 text-xs text-red-600">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
