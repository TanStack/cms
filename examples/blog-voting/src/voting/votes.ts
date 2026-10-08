/**
 * Voting for the blog-voting example — the worked reference for the `voting`
 * skill (`.claude/skills/voting/SKILL.md`).
 *
 * Design (§1–§3 of the skill):
 * - Votes are CMS documents in the `vote` collection (audit trail for free).
 * - One vote per (post, voter), enforced by the deterministic id
 *   `vote:<postId>:<voterId>` — the store PK is the uniqueness constraint.
 * - Toggle semantics: same value retracts, opposite value flips.
 * - Cached `upvotes`/`downvotes`/`score` on the post, recomputed from the
 *   vote collection after every write (self-healing, never client-supplied).
 * - Votes commit directly — the review queue is for content, not interactions.
 *
 * The pure functions (`castVoteForVoter`, `getVoteState`, `getTopPosts`) are
 * testable without HTTP; the `createServerFn` wrappers add auth + transport.
 */
import { createServerFn } from '@tanstack/react-start'
import {
  commitDocument,
  deleteDocument,
  queryDocuments,
  readDocument,
  readDocumentBySlug,
  requireAuthenticated,
} from '@tanstack/cms-core/server'
import type { Doc } from '@tanstack/cms-core'

export type VoteValue = 1 | -1

export interface VoteTally {
  upvotes: number
  downvotes: number
  score: number
}

export interface VoteState extends VoteTally {
  /** The caller's own vote: +1, -1, or 0 (none). */
  myVote: number
}

/**
 * Deterministic vote id — the one-vote-per-user constraint (§2 of the skill).
 * Voter ids come from the session, never from client input; reject ids that
 * would break the `vote:<post>:<voter>` shape.
 */
export function voteId(postId: string, voterId: string): string {
  if (!voterId || /[:/]/.test(voterId)) {
    throw new Error(`Invalid voter id: ${JSON.stringify(voterId)}`)
  }
  if (!postId || /[:/]/.test(postId)) {
    throw new Error(`Invalid post id: ${JSON.stringify(postId)}`)
  }
  return `vote:${postId}:${voterId}`
}

function resolvePost(postId: string): { id: string; doc: Doc } {
  const direct = readDocument('post', postId)
  if (direct) return { id: postId, doc: direct }
  const bySlug = readDocumentBySlug('post', postId)
  if (bySlug) return { id: bySlug.id, doc: bySlug.doc }
  throw new Error(`Post not found: ${postId}`)
}

function tallyVotes(postId: string): VoteTally {
  const votes = queryDocuments({ collection: 'vote', where: { post: postId } })
  let upvotes = 0
  let downvotes = 0
  for (const v of votes.items) {
    const val = Number((v.doc as Record<string, unknown>).value)
    if (val > 0) upvotes++
    else if (val < 0) downvotes++
  }
  return { upvotes, downvotes, score: upvotes - downvotes }
}

/**
 * Cast (or retract, or flip) a vote. Returns the fresh tally.
 * Throws on invalid input, unknown post, or unauthenticated caller
 * (the server-function wrapper enforces auth; callers of this function
 * pass an already-verified voter id).
 */
export function castVoteForVoter(
  postId: string,
  value: VoteValue,
  voterId: string,
): VoteTally {
  if (value !== 1 && value !== -1) {
    throw new Error(`Invalid vote value: ${JSON.stringify(value)}`)
  }
  const { id: resolvedId, doc: post } = resolvePost(postId)
  const id = voteId(resolvedId, voterId)
  const existing = readDocument('vote', id)

  if (existing && Number((existing as Record<string, unknown>).value) === value) {
    deleteDocument('vote', id, { actor: voterId }) // retract: same value again
  } else {
    commitDocument(
      'vote',
      id,
      { post: resolvedId, voter: voterId, value },
      { actor: voterId },
    )
  }

  // Recount from source — never trust client-supplied counts.
  const tally = tallyVotes(resolvedId)
  commitDocument(
    'post',
    resolvedId,
    { ...(post as Record<string, unknown>), ...tally },
    { actor: voterId, summary: 'Vote tally update' },
  )
  return tally
}

/** What the UI needs for one post: counts + the caller's own vote. */
export function getVoteState(postId: string, voterId?: string): VoteState {
  const { id: resolvedId, doc: post } = resolvePost(postId)
  const rec = post as Record<string, unknown>
  const mine =
    voterId != null && voterId !== ''
      ? readDocument('vote', voteId(resolvedId, voterId))
      : null
  return {
    upvotes: Number(rec.upvotes ?? 0),
    downvotes: Number(rec.downvotes ?? 0),
    score: Number(rec.score ?? 0),
    myVote: mine ? Number((mine as Record<string, unknown>).value) : 0,
  }
}

/**
 * Top posts by score. `score` is a plain number field, so this is an indexed
 * filtered query; the sort runs over the filtered set (§5 of the skill).
 */
export function getTopPosts(limit = 10): Array<{
  id: string
  title: string
  score: number
  upvotes: number
  downvotes: number
}> {
  const { items } = queryDocuments({
    collection: 'post',
    publishedOnly: true,
    sort: { field: 'score', dir: 'desc' },
    limit,
  })
  return items.map((i) => {
    const rec = i.doc as Record<string, unknown>
    return {
      id: i.id,
      title: i.title,
      score: Number(rec.score ?? 0),
      upvotes: Number(rec.upvotes ?? 0),
      downvotes: Number(rec.downvotes ?? 0),
    }
  })
}

// --- Server-function wrappers (auth + transport) ---------------------------

export const castVote = createServerFn({ method: 'POST' })
  .inputValidator((d: { postId: string; value: VoteValue }) => d)
  .handler(async ({ data }) => {
    // §4 of the skill: the voter identity comes from the session, never
    // from client input.
    const session = await requireAuthenticated()
    const voterId = String((session.user as { id?: unknown } | undefined)?.id ?? '')
    return castVoteForVoter(data.postId, data.value, voterId)
  })

export const fetchVoteState = createServerFn({ method: 'GET' })
  .inputValidator((d: { postId: string }) => d)
  .handler(async ({ data }) => {
    // Best-effort session: unauthenticated readers still see counts.
    let voterId: string | undefined
    try {
      const session = await requireAuthenticated()
      voterId = String(
        (session.user as { id?: unknown } | undefined)?.id ?? '',
      )
    } catch {
      voterId = undefined
    }
    return getVoteState(data.postId, voterId)
  })

export const fetchTopPosts = createServerFn({ method: 'GET' })
  .inputValidator((d: { limit?: number }) => d)
  .handler(async ({ data }) => {
    return getTopPosts(Math.min(Math.max(data.limit ?? 10, 1), 50))
  })
