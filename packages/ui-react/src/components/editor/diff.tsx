/** Side-by-side field diff for an agent's proposed edit. */
import type { Doc } from '@tanstack/cms-core'
import { requireCollection } from '../../lib/collection'
import { adminT } from '../../lib/i18n'

export function Diff({
  collection,
  current,
  proposed,
  onApprove,
  onReject,
}: {
  /** The collection's name. */
  collection: string
  current: Doc
  proposed: Doc
  onApprove: () => void
  onReject: () => void
}) {
  const changes = requireCollection(collection).fields.filter(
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
          ? adminT('diff.updated')
          : String(v)
  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4">
      <h3 className="mb-2 text-sm font-semibold text-indigo-900">
        {adminT('diff.title')}
      </h3>
      {changes.length === 0 ? (
        <p className="text-xs text-indigo-700">{adminT('diff.noChanges')}</p>
      ) : (
        <ul className="space-y-2 text-xs">
          {changes.map((f) => (
            <li key={f.name}>
              <div className="font-medium text-indigo-900">{f.label}</div>
              {f.type === 'blocks' || f.type === 'image' ? (
                <div className="text-green-700">{adminT('diff.updated')}</div>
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
          {adminT('diff.approve')}
        </button>
        <button
          onClick={onReject}
          className="flex-1 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300"
        >
          {adminT('diff.reject')}
        </button>
      </div>
    </div>
  )
}
