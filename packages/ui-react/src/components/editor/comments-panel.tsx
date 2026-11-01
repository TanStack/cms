import { useCallback, useEffect, useState } from 'react'
import {
  callOp,
  deleteComment as deleteCommentFn,
  listComments,
  resolveComment as resolveCommentFn,
} from '@tanstack/cms-api/start'
import { useCmsAuth } from '../../lib/auth'
import { adminT } from '../../lib/i18n'

/** Client-side shape of a comment (mirrors core's `CommentRecord`). */
interface Comment {
  id: string
  collection: string
  docId: string
  fieldPath: string | null
  parentId: string | null
  author: string
  body: string
  createdAt: string
  resolved: boolean
  resolvedBy: string | null
  resolvedAt: string | null
}

/**
 * Threaded editorial comments for one document. Anyone who can read the
 * document can comment; the author or a reviewer can resolve or delete.
 */
export function CommentsPanel({
  collection,
  id,
}: {
  collection: string
  id: string
}) {
  const auth = useCmsAuth()
  const me = auth.user?.id ?? auth.user?.name
  const canDecide = auth.permissions.includes('review.decide')
  const [comments, setComments] = useState<Array<Comment>>([])
  const [body, setBody] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [replyBody, setReplyBody] = useState('')
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    const list = (await listComments({
      data: { collection, id },
    })) as Array<Comment>
    setComments(list)
  }, [collection, id])

  useEffect(() => {
    void reload()
  }, [reload])

  async function add(text: string, parentId: string | null) {
    const value = text.trim()
    if (!value || busy) return
    setBusy(true)
    try {
      await callOp({
        data: {
          name: 'add_comment',
          input: {
            collection,
            id,
            body: value,
            parentId: parentId ?? undefined,
          },
        },
      })
      setBody('')
      setReplyBody('')
      setReplyTo(null)
      await reload()
    } finally {
      setBusy(false)
    }
  }

  async function toggleResolved(c: Comment) {
    setBusy(true)
    try {
      await resolveCommentFn({ data: { id: c.id, resolved: !c.resolved } })
      await reload()
    } finally {
      setBusy(false)
    }
  }

  async function remove(c: Comment) {
    setBusy(true)
    try {
      await deleteCommentFn({ data: { id: c.id } })
      await reload()
    } finally {
      setBusy(false)
    }
  }

  const roots = comments.filter((c) => !c.parentId)
  const repliesOf = (rootId: string) =>
    comments.filter((c) => c.parentId === rootId)

  function canModify(c: Comment): boolean {
    return canDecide || c.author === me
  }

  function renderComment(c: Comment, isReply: boolean) {
    return (
      <li
        key={c.id}
        className={`py-2 first:pt-0 last:pb-0 ${isReply ? 'ml-4 border-l border-neutral-100 pl-3' : ''}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-neutral-800">{c.author}</span>
          <span className="text-[10px] text-neutral-400">
            {new Date(c.createdAt).toLocaleString()}
          </span>
        </div>
        {c.fieldPath && (
          <div className="text-[10px] text-indigo-600">
            {adminT('comments.onField', { field: c.fieldPath })}
          </div>
        )}
        <p
          className={`whitespace-pre-wrap ${c.resolved ? 'text-neutral-400 line-through' : 'text-neutral-700'}`}
        >
          {c.body}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
          {!isReply && (
            <button
              type="button"
              className="text-indigo-600 hover:underline"
              onClick={() => {
                setReplyTo(replyTo === c.id ? null : c.id)
                setReplyBody('')
              }}
            >
              {adminT('comments.reply')}
            </button>
          )}
          {canModify(c) && (
            <button
              type="button"
              disabled={busy}
              className="text-neutral-500 hover:underline disabled:opacity-40"
              onClick={() => void toggleResolved(c)}
            >
              {c.resolved
                ? adminT('comments.reopen')
                : adminT('comments.resolve')}
            </button>
          )}
          {canModify(c) && (
            <button
              type="button"
              disabled={busy}
              className="text-red-500 hover:underline disabled:opacity-40"
              onClick={() => void remove(c)}
            >
              {adminT('comments.delete')}
            </button>
          )}
          {c.resolved && c.resolvedBy && (
            <span className="text-neutral-400">
              {adminT('comments.resolved')} · {c.resolvedBy}
            </span>
          )}
        </div>
        {replyTo === c.id && (
          <div className="mt-2 flex gap-2">
            <input
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
              placeholder={adminT('comments.replyPlaceholder')}
              className="flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
            />
            <button
              type="button"
              disabled={busy || replyBody.trim() === ''}
              onClick={() => void add(replyBody, c.id)}
              className="rounded-md bg-indigo-600 px-2 py-1 text-xs font-medium text-white disabled:opacity-40"
            >
              {adminT('comments.reply')}
            </button>
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <h3 className="mb-2 text-sm font-semibold">
        {comments.length
          ? adminT('comments.titleCount', { count: comments.length })
          : adminT('comments.title')}
      </h3>
      {roots.length === 0 ? (
        <p className="text-xs text-neutral-400">{adminT('comments.empty')}</p>
      ) : (
        <ul className="max-h-72 divide-y divide-neutral-100 overflow-y-auto text-xs">
          {roots.map((root) => (
            <li key={root.id} className="py-1">
              <ul className="list-none">
                {renderComment(root, false)}
                {repliesOf(root.id).map((r) => renderComment(r, true))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        <input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={adminT('comments.placeholder')}
          aria-label={adminT('comments.title')}
          className="flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
        />
        <button
          type="button"
          disabled={busy || body.trim() === ''}
          onClick={() => void add(body, null)}
          className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-40"
        >
          {adminT('comments.add')}
        </button>
      </div>
    </div>
  )
}
