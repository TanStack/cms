/**
 * Public comments — the WordPress comment model that core's *editorial*
 * comments (reviewer notes on a document) don't cover. A visitor-submitted
 * comment lands as `pending` and a moderator approves, marks spam, or trashes
 * it. The collection is plain CMS data, so it also shows up in the content list.
 *
 * Imported by the plugin definition (Vite-config-load safe): uses only the
 * `@tanstack/cms-core/definition` subpath.
 */
import { defineCollection } from '@tanstack/cms-core/definition'

/** The moderation states a comment moves through. */
export const COMMENT_STATUSES = [
  'pending',
  'approved',
  'spam',
  'trash',
] as const
export type CommentStatus = (typeof COMMENT_STATUSES)[number]

/** Default collection name for public comments. */
export const DEFAULT_COMMENTS_COLLECTION = 'wp_comments'

/** Moderation action → the status it produces. Pure, so it is unit-testable. */
const TRANSITIONS: Record<string, CommentStatus> = {
  approve: 'approved',
  unapprove: 'pending',
  spam: 'spam',
  trash: 'trash',
}

/** The status a moderation action yields, or null for an unknown action. */
export function moderatedStatus(action: string): CommentStatus | null {
  return TRANSITIONS[action] ?? null
}

/** Build the public-comments collection (status field drives moderation). */
export function commentsCollection(
  config: { name?: string; label?: string } = {},
) {
  return defineCollection({
    name: config.name ?? DEFAULT_COMMENTS_COLLECTION,
    label: config.label ?? 'Comments',
    titleField: 'author',
    admin: { columns: ['author', 'status', 'targetPath'] },
    fields: [
      { name: 'author', label: 'Author', type: 'text', required: true },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'body', label: 'Comment', type: 'textarea', required: true },
      {
        name: 'targetCollection',
        label: 'On Collection',
        type: 'text',
        defaultValue: '',
      },
      {
        name: 'targetId',
        label: 'On Document',
        type: 'text',
        defaultValue: '',
      },
      { name: 'targetPath', label: 'On Path', type: 'text', defaultValue: '' },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: [...COMMENT_STATUSES],
        defaultValue: 'pending',
      },
      { name: 'submittedAt', label: 'Submitted', type: 'datetime' },
    ],
  })
}
