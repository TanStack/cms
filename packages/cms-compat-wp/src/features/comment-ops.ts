/**
 * Server ops behind the public-comments feature: a `public` submit op (a
 * visitor posts a comment, which lands as `pending`) and a `settings.manage`
 * moderation op (approve / spam / trash / unapprove). Runtime-only — safe to
 * import `@tanstack/cms-core/server` here.
 */
import { z } from 'zod'
import { defineOp } from '@tanstack/cms-core'
import { commitDocument, getAs, systemContext } from '@tanstack/cms-core/server'
import {
  COMMENT_STATUSES,
  DEFAULT_COMMENTS_COLLECTION,
  moderatedStatus,
} from './comments.ts'

/** Op names (stable; the public site and the moderation screen call these). */
export const SUBMIT_COMMENT_OP = 'compatWpSubmitComment'
export const MODERATE_COMMENT_OP = 'compatWpModerateComment'

/** A short unique comment id. */
function commentId(): string {
  return `wpc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

const submitInput = z.object({
  author: z.string().min(1).max(120),
  body: z.string().min(1).max(10000),
  email: z.string().email().optional(),
  targetCollection: z.string().max(120).optional(),
  targetId: z.string().max(200).optional(),
  targetPath: z.string().max(400).optional(),
})

/** Public: accept a visitor comment. It is stored `pending` for moderation. */
export const submitCommentOp = defineOp({
  name: SUBMIT_COMMENT_OP,
  method: 'POST',
  access: 'public',
  description: 'Submit a public comment. Stored as pending until moderated.',
  input: submitInput,
  run: async (input) => {
    const id = commentId()
    await commitDocument(DEFAULT_COMMENTS_COLLECTION, id, {
      author: input.author,
      body: input.body,
      email: input.email ?? '',
      targetCollection: input.targetCollection ?? '',
      targetId: input.targetId ?? '',
      targetPath: input.targetPath ?? '',
      status: 'pending',
      submittedAt: new Date().toISOString(),
    })
    return { ok: true, id, status: 'pending' as const }
  },
})

const moderateInput = z.object({
  id: z.string().min(1),
  action: z.enum(['approve', 'unapprove', 'spam', 'trash']),
})

/** Moderator: move a comment to a new status (approve / spam / trash). */
export const moderateCommentOp = defineOp({
  name: MODERATE_COMMENT_OP,
  method: 'POST',
  access: 'settings.manage',
  description: 'Moderate a comment: approve, unapprove, mark spam, or trash.',
  input: moderateInput,
  run: async (input) => {
    const status = moderatedStatus(input.action)
    if (!status || !COMMENT_STATUSES.includes(status)) {
      throw new Error(`Unknown moderation action: ${input.action}`)
    }
    const existing = (
      await getAs(systemContext('wp comment moderation'), {
        collection: DEFAULT_COMMENTS_COLLECTION,
        id: input.id,
        staged: false,
        populate: false,
      })
    )?.doc
    if (!existing) throw new Error(`Comment not found: ${input.id}`)
    await commitDocument(DEFAULT_COMMENTS_COLLECTION, input.id, {
      ...existing,
      status,
    })
    return { ok: true, id: input.id, status }
  },
})

/** Both comment ops, for the plugin runtime. */
export const commentOps = [submitCommentOp, moderateCommentOp]
