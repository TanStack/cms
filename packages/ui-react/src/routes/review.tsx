import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { collections, hasPermission } from '@tanstack/cms-core'
import {
  act as actOn,
  approveChange,
  rejectChange,
  reviewSnapshot,
} from '@tanstack/cms-api/start'
import { AdminShell, CommentsPanel } from '../primitives'
import { routeSession, useCan, useCmsAuth } from '../lib/auth'
import { adminRich, adminT } from '../lib/i18n'
import type { AdminMessageId } from '../lib/i18n'
import type { ActionDescriptor } from '@tanstack/cms-core'
import type { AuditRecord, Pending } from '@tanstack/cms-core/server'
import '../app-renderers'

export const Route = createFileRoute('/review')({
  loader: ({ context }) =>
    hasPermission(routeSession(context), 'content.read')
      ? reviewSnapshot()
      : { pending: [], audit: [] },
  component: ReviewPage,
})

const ACTOR_LABELS: Record<string, AdminMessageId> = {
  'content-agent': 'review.actor.contentAgent',
  mcp: 'review.actor.mcp',
  webmcp: 'review.actor.webmcp',
}

function actorLabel(actor: string): string {
  const id = ACTOR_LABELS[actor]
  return id ? adminT(id) : actor
}

const TYPE_LABELS = {
  create: 'review.type.create',
  update: 'review.type.update',
  delete: 'review.type.delete',
} as const satisfies Record<Pending['type'], AdminMessageId>

const DECISION_LABELS = {
  approved: 'review.decision.approved',
  rejected: 'review.decision.rejected',
  discarded: 'review.decision.discarded',
  refused: 'review.decision.refused',
  transitioned: 'review.decision.transitioned',
  staged: 'review.decision.staged',
} as const satisfies Record<
  NonNullable<AuditRecord['decision']>,
  AdminMessageId
>

/**
 * Strategy actions the review page runs with dedicated controls (`approve`,
 * `reject`, `schedule`) or not at all (the ones that carry a document).
 */
const NOT_GENERIC = new Set([
  'approve',
  'reject',
  'schedule',
  'edit',
  'submit',
  'draft',
  'import',
])

const TONE_CLASSES: Record<NonNullable<ActionDescriptor['tone']>, string> = {
  primary: 'bg-green-600 text-white hover:bg-green-700',
  danger: 'bg-white text-red-700 ring-1 ring-red-300 hover:bg-red-50',
  default: 'bg-white text-neutral-700 ring-1 ring-neutral-300',
}

function ReviewPage() {
  const { pending, audit } = Route.useLoaderData()
  const { ai } = useCmsAuth()
  const canDecide = useCan('review.decide')
  const canPublish = useCan('content.publish')
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<
    Record<string, { message: string; conflict: boolean; publish?: boolean }>
  >({})

  const versionOf = (id: string) =>
    pending.find((proposal) => proposal.id === id)?.version ?? 0

  async function run(
    id: string,
    call: () => Promise<unknown>,
    publish?: boolean,
  ) {
    setBusy(id)
    setErrors((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    try {
      await call()
      await router.invalidate()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const conflict =
        (e as { code?: unknown } | null)?.code === 'CONFLICT' ||
        /changed after this proposal was staged/.test(message)
      setErrors((prev) => ({ ...prev, [id]: { message, conflict, publish } }))
    } finally {
      setBusy(null)
    }
  }

  function act(
    id: string,
    decision: 'approve' | 'reject',
    publish?: boolean,
    force?: boolean,
  ) {
    const expectedVersion = versionOf(id)
    return run(
      id,
      () =>
        decision === 'approve'
          ? approveChange({ data: { id, publish, force, expectedVersion } })
          : rejectChange({ data: { id, expectedVersion } }),
      publish,
    )
  }

  function runAction(id: string, action: string, publishAt?: string | null) {
    const proposal = pending.find((p) => p.id === id)
    if (!proposal) return Promise.resolve()
    return run(id, () =>
      actOn({
        data: {
          collection: proposal.collection,
          id: proposal.docId,
          action,
          expectedVersion: versionOf(id),
          ...(publishAt !== undefined ? { publishAt } : {}),
        },
      }),
    )
  }

  return (
    <AdminShell>
      <div className="space-y-8">
        <div>
          <h2 className="text-lg font-semibold">{adminT('nav.review')}</h2>
          <p className="text-sm text-neutral-500">{adminT('review.intro')}</p>
        </div>

        {pending.length === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-8 text-center text-sm text-neutral-500">
            {adminT(ai?.text ? 'review.emptyWithAgent' : 'review.empty')}
          </p>
        ) : (
          <ul className="space-y-4">
            {pending.map((p) => {
              const error = errors[p.id]
              const isDelete = p.type === 'delete'
              const isCreate = p.type === 'create'
              const isDraftProposal =
                !isDelete && !p.after.published && !p.after.publishAt
              const collectionLabel =
                collections()[p.collection]?.label ?? p.collection
              const offered = new Set(p.review.actions.map((a) => a.type))
              const generic = p.review.actions.filter(
                (a) => !NOT_GENERIC.has(a.type),
              )
              return (
                <li
                  key={p.id}
                  className={`rounded-lg border bg-white p-4 ${
                    isDelete ? 'border-red-200' : 'border-indigo-200'
                  }`}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="text-sm">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium uppercase ${
                          isDelete
                            ? 'bg-red-100 text-red-700'
                            : isCreate
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-indigo-100 text-indigo-700'
                        }`}
                      >
                        {adminT(TYPE_LABELS[p.type])}
                      </span>{' '}
                      <span className="font-semibold">{collectionLabel}</span> /{' '}
                      {p.docId}{' '}
                      <span
                        data-testid="review-state"
                        className={`rounded px-2 py-0.5 text-xs font-medium ${
                          p.review.stranded
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-neutral-100 text-neutral-700'
                        }`}
                      >
                        {p.review.label}
                      </span>
                      {p.publishAt && (
                        <span className="ml-1 rounded bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">
                          {adminT('review.scheduledFor', {
                            at: new Date(p.publishAt).toLocaleString(),
                          })}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-neutral-500">
                      {typeof p.after._assignee === 'string' &&
                        p.after._assignee && (
                          <span className="rounded bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                            {adminT('assignee.label')}: {p.after._assignee}
                          </span>
                        )}
                      {actorLabel(p.actor)}
                    </div>
                  </div>
                  {p.review.stranded && (
                    <div
                      role="note"
                      className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                    >
                      <p className="font-medium">{adminT('review.stranded')}</p>
                      <p className="mt-1">{p.review.stranded}</p>
                    </div>
                  )}
                  {isDelete && (
                    <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                      {adminRich('review.deleteWarning', {
                        target: (
                          <span className="font-semibold">
                            {collectionLabel}/{p.docId}
                          </span>
                        ),
                      })}
                    </div>
                  )}
                  {p.instruction && (
                    <p className="mb-3 text-xs italic text-neutral-500">
                      “{p.instruction}”
                    </p>
                  )}
                  <PendingDiff pending={p} />
                  {!isDelete && (
                    <div className="mt-3">
                      <CommentsPanel collection={p.collection} id={p.docId} />
                    </div>
                  )}
                  {error && (
                    <div
                      role="alert"
                      className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                    >
                      {error.conflict ? (
                        <>
                          <p className="font-medium">
                            {adminT('review.conflict')}
                          </p>
                          <p className="mt-1">
                            {adminT('review.conflictHelp')}
                          </p>
                          {canDecide && (
                            <button
                              onClick={() =>
                                void act(p.id, 'approve', error.publish, true)
                              }
                              disabled={busy === p.id}
                              className="mt-2 rounded-md bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-40"
                            >
                              {adminT('review.approveAnyway')}
                            </button>
                          )}
                        </>
                      ) : (
                        error.message
                      )}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {offered.has('approve') && !canPublish && (
                      <button
                        onClick={() => void act(p.id, 'approve')}
                        disabled={busy === p.id}
                        className="rounded-md bg-green-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-40"
                      >
                        {adminT('review.approve')}
                      </button>
                    )}
                    {offered.has('approve') && canPublish && (
                      <button
                        onClick={() =>
                          void act(
                            p.id,
                            'approve',
                            isDelete
                              ? undefined
                              : isDraftProposal
                                ? true
                                : undefined,
                          )
                        }
                        disabled={busy === p.id}
                        className={`rounded-md px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40 ${
                          isDelete
                            ? 'bg-red-600 hover:bg-red-700'
                            : 'bg-green-600 hover:bg-green-700'
                        }`}
                      >
                        {adminT(
                          isDelete
                            ? 'review.approveDelete'
                            : 'review.approvePublish',
                        )}
                      </button>
                    )}
                    {offered.has('approve') &&
                      canPublish &&
                      isDraftProposal && (
                        <button
                          onClick={() => void act(p.id, 'approve', false)}
                          disabled={busy === p.id}
                          className="rounded-md bg-indigo-50 px-3 py-1.5 text-sm font-medium text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100 disabled:opacity-40"
                        >
                          {adminT('review.approveDraft')}
                        </button>
                      )}
                    {offered.has('reject') && (
                      <button
                        onClick={() => void act(p.id, 'reject')}
                        disabled={busy === p.id}
                        className="rounded-md bg-white px-4 py-1.5 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300 disabled:opacity-40"
                      >
                        {adminT('review.reject')}
                      </button>
                    )}
                    {generic.map((action) => (
                      <button
                        key={action.type}
                        onClick={() => void runAction(p.id, action.type)}
                        disabled={busy === p.id}
                        className={`rounded-md px-4 py-1.5 text-sm font-medium disabled:opacity-40 ${
                          TONE_CLASSES[action.tone ?? 'default']
                        }`}
                      >
                        {action.label}
                      </button>
                    ))}
                    {offered.has('schedule') && (
                      <ScheduleControl
                        publishAt={p.publishAt ?? null}
                        disabled={busy === p.id}
                        onSchedule={(at) =>
                          void runAction(p.id, 'schedule', at)
                        }
                      />
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {audit.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold text-neutral-700">
              {adminT('review.audit')}
            </h3>
            <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-xs">
              {audit.map((a) => {
                const isDelete = (a.type as string) === 'delete'
                const isCreate = (a.type as string) === 'create'
                return (
                  <li
                    key={a.id}
                    className="flex items-center justify-between px-4 py-2"
                  >
                    <span className="flex items-center gap-1.5">
                      <span
                        className={
                          a.decision === 'approved'
                            ? 'font-medium text-green-700'
                            : 'font-medium text-neutral-500'
                        }
                      >
                        {adminT(DECISION_LABELS[a.decision ?? 'rejected'])}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                          isDelete
                            ? 'bg-red-100 text-red-700'
                            : isCreate
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-indigo-50 text-indigo-700'
                        }`}
                      >
                        {adminT(TYPE_LABELS[a.type ?? 'update'])}
                      </span>
                      <span>
                        {a.collection}/{a.docId}
                      </span>
                    </span>
                    <span className="text-neutral-500">
                      {actorLabel(a.actor)} ·{' '}
                      {new Date(a.at).toLocaleTimeString()}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </AdminShell>
  )
}

/** Set or clear when a change set goes live (the strategy's `schedule` action). */
function ScheduleControl({
  publishAt,
  disabled,
  onSchedule,
}: {
  publishAt: string | null
  disabled: boolean
  onSchedule: (at: string | null) => void
}) {
  const [value, setValue] = useState('')
  return (
    <span className="flex items-center gap-2 text-xs text-neutral-600">
      <label className="flex items-center gap-1">
        {adminT('review.scheduleAt')}
        <input
          type="datetime-local"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="rounded border border-neutral-300 px-2 py-1"
        />
      </label>
      <button
        onClick={() => value && onSchedule(new Date(value).toISOString())}
        disabled={disabled || !value}
        className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-sky-700 ring-1 ring-sky-200 hover:bg-sky-50 disabled:opacity-40"
      >
        {adminT('review.schedule')}
      </button>
      {publishAt && (
        <button
          onClick={() => onSchedule(null)}
          disabled={disabled}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 disabled:opacity-40"
        >
          {adminT('review.clearSchedule')}
        </button>
      )}
    </span>
  )
}

function PendingDiff({ pending }: { pending: Pending }) {
  const collection = collections()[pending.collection]
  const fields = [
    ...(collection?.fields ?? []),
    {
      name: 'publishAt',
      label: adminT('editor.scheduledPublish'),
      type: 'datetime' as const,
    },
    { name: 'locale', label: adminT('editor.locale'), type: 'text' as const },
  ]
  const isDelete = (pending.type as string) === 'delete'
  const beforeDoc = pending.before ?? null
  const afterDoc = (pending.after as Record<string, unknown> | null) ?? {}

  const scalar = (v: unknown) =>
    v === '' || v == null
      ? '∅'
      : Array.isArray(v)
        ? v.length === 0
          ? '∅'
          : v.join(', ')
        : typeof v === 'object'
          ? JSON.stringify(v)
          : String(v)

  if (isDelete) {
    const removedFields = fields.filter((f) => {
      const val = beforeDoc?.[f.name]
      if (val === undefined || val === null || val === '') return false
      if (Array.isArray(val) && val.length === 0) return false
      return true
    })
    return (
      <ul className="space-y-2 text-xs">
        {removedFields.map((f) => (
          <li key={f.name}>
            <div className="font-medium text-neutral-700">{f.label}</div>
            {f.type === 'blocks' || f.type === 'image' ? (
              <div className="text-red-700 line-through">
                {f.type === 'blocks'
                  ? adminT('review.blockCount', {
                      count: Array.isArray(beforeDoc?.[f.name])
                        ? (beforeDoc[f.name] as Array<unknown>).length
                        : 0,
                    })
                  : String(
                      beforeDoc?.[f.name] ?? adminT('review.imageRemoved'),
                    )}
              </div>
            ) : (
              <div className="text-red-700 line-through">
                {scalar(beforeDoc?.[f.name])}
              </div>
            )}
          </li>
        ))}
      </ul>
    )
  }

  const changed = fields.filter(
    (f) =>
      JSON.stringify(beforeDoc?.[f.name] ?? '') !==
      JSON.stringify(afterDoc[f.name] ?? ''),
  )

  return (
    <ul className="space-y-2 text-xs">
      {changed.map((f) => (
        <li key={f.name}>
          <div className="font-medium text-neutral-700">{f.label}</div>
          {f.type === 'blocks' || f.type === 'image' ? (
            <div className="text-green-700">
              {f.type === 'blocks'
                ? adminT('review.blockCount', {
                    count: Array.isArray(afterDoc[f.name])
                      ? (afterDoc[f.name] as Array<unknown>).length
                      : 0,
                  })
                : adminT('review.imageUpdated')}
            </div>
          ) : (
            <>
              {beforeDoc && (
                <div className="text-red-700 line-through">
                  {scalar(beforeDoc[f.name])}
                </div>
              )}
              <div className="text-green-700">{scalar(afterDoc[f.name])}</div>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
