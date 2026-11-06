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
  requireAuthenticated,
  publicContext,
  systemContext,
  getAs,
  listAs,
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

/** Votes and the cached tallies are maintained by the server, not the voter. */
const VOTES = systemContext('voting: votes and tallies are server-owned')

/** A published post by id or slug: voters only ever see published posts. */
async function resolvePost(postId: string): Promise<{ id: string; doc: Doc }> {
  const ctx = publicContext()
  const post =
    (await getAs(ctx, { collection: 'post', id: postId, populate: false })) ??
    (await getAs(ctx, {
      collection: 'post',
      locator: postId,
      populate: false,
    }))
  if (post) return { id: post.id, doc: post.doc }
  throw new Error(`Post not found: ${postId}`)
}

async function tallyVotes(postId: string): Promise<VoteTally> {
  let upvotes = 0
  let downvotes = 0
  let cursor: string | undefined
  do {
    const votes = await listAs(VOTES, {
      collection: 'vote',
      where: { post: postId },
      limit: 500,
      cursor,
      populate: false,
    })
    for (const v of votes.items) {
      const val = Number((v.doc as Record<string, unknown>).value)
      if (val > 0) upvotes++
      else if (val < 0) downvotes++
    }
    cursor = votes.nextCursor
  } while (cursor)
  return { upvotes, downvotes, score: upvotes - downvotes }
}

/**
 * Cast (or retract, or flip) a vote. Returns the fresh tally.
 * Throws on invalid input, unknown post, or unauthenticated caller
 * (the server-function wrapper enforces auth; callers of this function
 * pass an already-verified voter id).
 */
export async function castVoteForVoter(
  postId: string,
  value: VoteValue,
  voterId: string,
): Promise<VoteTally> {
  if (value !== 1 && value !== -1) {
    throw new Error(`Invalid vote value: ${JSON.stringify(value)}`)
  }
  const { id: resolvedId } = await resolvePost(postId)
  const id = voteId(resolvedId, voterId)
  const existing =
    (
      await getAs(VOTES, {
        collection: 'vote',
        id,
        staged: false,
        populate: false,
      })
    )?.doc ?? null

  if (
    existing &&
    Number((existing as Record<string, unknown>).value) === value
  ) {
    await deleteDocument('vote', id, { actor: voterId }) // retract: same value again
  } else {
    await commitDocument(
      'vote',
      id,
      { post: resolvedId, voter: voterId, value },
      { actor: voterId },
    )
  }

  // Recount from source — never trust client-supplied counts.
  const tally = await tallyVotes(resolvedId)
  const stored =
    (
      await getAs(VOTES, {
        collection: 'post',
        id: resolvedId,
        staged: false,
        populate: false,
      })
    )?.doc ?? null
  await commitDocument(
    'post',
    resolvedId,
    { ...(stored as Record<string, unknown>), ...tally },
    { actor: voterId, summary: 'Vote tally update' },
  )
  return tally
}

/** What the UI needs for one post: counts + the caller's own vote. */
export async function getVoteState(
  postId: string,
  voterId?: string,
): Promise<VoteState> {
  const { id: resolvedId, doc: post } = await resolvePost(postId)
  const rec = post as Record<string, unknown>
  const mine =
    voterId != null && voterId !== ''
      ? ((
          await getAs(VOTES, {
            collection: 'vote',
            id: voteId(resolvedId, voterId),
            staged: false,
            populate: false,
          })
        )?.doc ?? null)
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
export async function getTopPosts(limit = 10): Promise<
  Array<{
    id: string
    title: string
    score: number
    upvotes: number
    downvotes: number
  }>
> {
  const { items } = await listAs(publicContext(), {
    collection: 'post',
    sort: { field: 'score', dir: 'desc' },
    limit,
    populate: false,
  })
  return items.map((i) => {
    const rec = i.doc as Record<string, unknown>
    return {
      id: i.id,
      title: typeof rec.title === 'string' && rec.title ? rec.title : i.id,
      score: Number(rec.score ?? 0),
      upvotes: Number(rec.upvotes ?? 0),
      downvotes: Number(rec.downvotes ?? 0),
    }
  })
}

// --- Server-function wrappers (auth + transport) ---------------------------

export const castVote = createServerFn({ method: 'POST' })
  .validator((d: { postId: string; value: VoteValue }) => d)
  .handler(async ({ data }) => {
    // §4 of the skill: the voter identity comes from the session, never
    // from client input.
    const session = await requireAuthenticated()
    const voterId = String(
      (session.user as { id?: unknown } | undefined)?.id ?? '',
    )
    return castVoteForVoter(data.postId, data.value, voterId)
  })

export const fetchVoteState = createServerFn({ method: 'GET' })
  .validator((d: { postId: string }) => d)
  .handler(async ({ data }) => {
    // Best-effort session: unauthenticated readers still see counts.
    let voterId: string | undefined
    try {
      const session = await requireAuthenticated()
      voterId = String((session.user as { id?: unknown } | undefined)?.id ?? '')
    } catch {
      voterId = undefined
    }
    return getVoteState(data.postId, voterId)
  })

export const fetchTopPosts = createServerFn({ method: 'GET' })
  .validator((d: { limit?: number }) => d)
  .handler(async ({ data }) => {
    return getTopPosts(Math.min(Math.max(data.limit ?? 10, 1), 50))
  })
