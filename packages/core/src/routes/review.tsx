import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { collections } from '../schema'
import { approveChange, rejectChange, reviewSnapshot } from '../server/api'
import { AdminShell } from '../components/admin-shell'
import type { Pending } from '../server/store'

export const Route = createFileRoute('/review')({
  loader: () => reviewSnapshot(),
  component: ReviewPage,
})

const ACTOR_LABELS: Record<string, string> = {
  'content-agent': 'Content agent',
  mcp: 'MCP (external agent)',
  webmcp: 'WebMCP (browser agent)',
}

function ReviewPage() {
  const { pending, audit } = Route.useLoaderData()
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)

  async function act(id: string, decision: 'approve' | 'reject') {
    setBusy(id)
    try {
      if (decision === 'approve') await approveChange({ data: { id } })
      else await rejectChange({ data: { id } })
      await router.invalidate()
    } finally {
      setBusy(null)
    }
  }

  return (
    <AdminShell>
      <div className="space-y-8">
        <div>
          <h2 className="text-lg font-semibold">Review queue</h2>
          <p className="text-sm text-neutral-500">
            Every change proposed by an agent — in-app, MCP, or WebMCP — waits
            here for human approval. Nothing is published until you approve it.
          </p>
        </div>

        {pending.length === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-8 text-center text-sm text-neutral-400">
            Nothing waiting for review. Ask the content agent to create
            something.
          </p>
        ) : (
          <ul className="space-y-4">
            {pending.map((p) => (
              <li
                key={p.id}
                className="rounded-lg border border-indigo-200 bg-white p-4"
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-sm">
                    <span className="rounded bg-indigo-100 px-2 py-0.5 text-xs font-medium uppercase text-indigo-700">
                      {p.type}
                    </span>{' '}
                    <span className="font-semibold">
                      {collections()[p.collection]?.label ?? p.collection}
                    </span>{' '}
                    / {p.docId}
                  </div>
                  <div className="text-xs text-neutral-400">
                    {ACTOR_LABELS[p.actor] ?? p.actor}
                  </div>
                </div>
                {p.instruction && (
                  <p className="mb-3 text-xs italic text-neutral-500">
                    “{p.instruction}”
                  </p>
                )}
                <PendingDiff pending={p} />
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => act(p.id, 'approve')}
                    disabled={busy === p.id}
                    className="rounded-md bg-green-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
                  >
                    Approve &amp; publish
                  </button>
                  <button
                    onClick={() => act(p.id, 'reject')}
                    disabled={busy === p.id}
                    className="rounded-md bg-white px-4 py-1.5 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300 disabled:opacity-40"
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {audit.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold text-neutral-700">
              Audit trail
            </h3>
            <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-xs">
              {audit.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between px-4 py-2"
                >
                  <span>
                    <span
                      className={
                        a.decision === 'approved'
                          ? 'font-medium text-green-700'
                          : 'font-medium text-neutral-400'
                      }
                    >
                      {a.decision}
                    </span>{' '}
                    {a.type} {a.collection}/{a.docId}
                  </span>
                  <span className="text-neutral-400">
                    {ACTOR_LABELS[a.actor] ?? a.actor} ·{' '}
                    {new Date(a.at).toLocaleTimeString()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </AdminShell>
  )
}

function PendingDiff({ pending }: { pending: Pending }) {
  const collection = collections()[pending.collection]
  const fields = collection?.fields ?? []
  const changed = fields.filter(
    (f) =>
      JSON.stringify(pending.before?.[f.name]) !==
      JSON.stringify(pending.after[f.name]),
  )
  const scalar = (v: unknown) =>
    v === '' || v == null
      ? '∅'
      : typeof v === 'object'
        ? '(updated)'
        : String(v)
  return (
    <ul className="space-y-2 text-xs">
      {changed.map((f) => (
        <li key={f.name}>
          <div className="font-medium text-neutral-700">{f.label}</div>
          {f.type === 'blocks' || f.type === 'image' ? (
            <div className="text-green-700">
              {f.type === 'blocks'
                ? `${Array.isArray(pending.after[f.name]) ? (pending.after[f.name] as Array<unknown>).length : 0} block(s)`
                : '(image updated)'}
            </div>
          ) : (
            <>
              {pending.before && (
                <div className="text-red-700 line-through">
                  {scalar(pending.before[f.name])}
                </div>
              )}
              <div className="text-green-700">
                {scalar(pending.after[f.name])}
              </div>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
