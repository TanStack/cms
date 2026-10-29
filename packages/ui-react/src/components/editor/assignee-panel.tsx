import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { callOp } from '@tanstack/cms-api/start'
import { useCmsAuth } from '../../lib/auth'
import { adminT } from '../../lib/i18n'

/**
 * Show and change a document's assignee. Writes through the `assign_document`
 * op (committed, audited, revisioned) and refreshes the editor loader.
 */
export function AssigneePanel({
  collection,
  id,
  assignee,
  canWrite,
}: {
  collection: string
  id: string
  assignee?: string
  canWrite: boolean
}) {
  const auth = useCmsAuth()
  const me = auth.user?.id ?? auth.user?.name
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(assignee ?? '')
  const [busy, setBusy] = useState(false)

  async function save(next: string) {
    setBusy(true)
    try {
      await callOp({
        data: {
          name: 'assign_document',
          input: { collection, id, assignee: next },
        },
      })
      setEditing(false)
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <h3 className="mb-2 text-sm font-semibold">{adminT('assignee.label')}</h3>
      {!editing ? (
        <div className="flex items-center justify-between gap-2 text-xs">
          {assignee ? (
            <span className="rounded bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
              {assignee}
            </span>
          ) : (
            <span className="text-neutral-400">
              {adminT('assignee.unassigned')}
            </span>
          )}
          {canWrite && (
            <div className="flex gap-2">
              {me && assignee !== me && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void save(me)}
                  className="rounded border border-neutral-300 px-2 py-1 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
                >
                  {adminT('assignee.assign')}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setValue(assignee ?? '')
                  setEditing(true)
                }}
                className="text-indigo-600 hover:underline disabled:opacity-40"
              >
                {adminT('assignee.change')}
              </button>
              {assignee && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void save('')}
                  className="text-red-500 hover:underline disabled:opacity-40"
                >
                  {adminT('assignee.clear')}
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex gap-2">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={adminT('assignee.placeholder')}
            className="flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(value)}
            className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-40"
          >
            {adminT('assignee.save')}
          </button>
        </div>
      )}
    </div>
  )
}
