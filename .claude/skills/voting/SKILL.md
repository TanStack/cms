---
name: voting
description: Build a native upvote/downvote (voting) feature on a TanStack CMS (@tanstack/cms-core) app. Use when the user asks to add voting, likes, reactions, upvotes, "hacker news style" ranking, or "reddit style" scores to posts or any collection. Produces schema additions, a vote write path with one-vote-per-user semantics, indexed read paths (counts, top-N), a vote UI component, and tests — all native to the CMS (collections, queryDocuments, audit) rather than a bolted-on plugin.
---

# Voting on TanStack CMS

Add Reddit/HN-style upvote/downvote voting to a [`@tanstack/cms-core`](../../../packages/core)
app. The worked reference for everything below is
[`examples/blog-voting`](../../../examples/blog-voting): the blog example plus
`src/cms.config.ts` (the `vote` collection + count fields), `src/voting/`
(the write/read paths, component, and tests). When in doubt, read that.

The core idea: **votes are CMS documents, not a side table.** A WordPress
plugin would bolt on its own tables, admin screens, and audit. Here the
feature is native — votes live in a collection (so they get revisions,
relations, admin UI, and MCP tools for free), counts are schema fields (so
they sort and filter through the indexed read path), and the write path is a
server function composed from the same store primitives the admin uses.

## 0. Prerequisites

- A TanStack CMS app (thin consumer: `cms.config.ts` + routes), e.g. a copy of
  [`examples/blog`](../../../examples/blog).
- Decide **what is votable** (posts? comments? pages?) and **who can vote**
  (authenticated users only is the default; see §4). One votable collection
  keeps this simple; repeat §2–§3 per collection for more.

## 1. Design decisions (make these explicit before coding)

| Decision          | Recommended default                                                   | Why                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vote granularity  | +1 / −1 (up/down)                                                     | Likes-only is a degenerate case: omit `downvotes` and the down button                                                                                                              |
| One vote per user | Enforced by deterministic vote id (see §2)                            | The store has no unique constraints; the id _is_ the constraint                                                                                                                    |
| Toggle semantics  | Clicking the active vote retracts it; clicking the opposite flips it  | Matches user expectations from Reddit/HN                                                                                                                                           |
| Counts            | Cached `upvotes`/`downvotes`/`score` number fields on the votable doc | Keeps reads O(1) and sortable; recomputed from votes, never trusted from the client                                                                                                |
| Review queue?     | **No.** Votes commit directly                                         | The review queue is for _content_ awaiting human approval. Votes are user interactions; the vote documents themselves are the audit trail (revisions give you who-voted-what-when) |
| Anonymous votes   | Not by default                                                        | Anonymous voting invites brigading and can't do one-vote-per-user. If the product needs it, say so explicitly and accept the tradeoffs (§4)                                        |

## 2. Model the schema → `src/cms.config.ts`

Add a `vote` collection and count fields on the votable collection:

```ts
vote: defineCollection({
  name: 'vote',
  label: 'Votes',
  titleField: 'id', // votes have no human title; the id is descriptive
  fields: [
    { name: 'post', label: 'Post', type: 'relation', collection: 'post' },
    { name: 'voter', label: 'Voter', type: 'text' },   // session user id — never client input
    { name: 'value', label: 'Value', type: 'number' }, // +1 or -1
  ],
}),
```

And on `post`, add:

```ts
{ name: 'upvotes', label: 'Upvotes', type: 'number' },
{ name: 'downvotes', label: 'Downvotes', type: 'number' },
{ name: 'score', label: 'Score', type: 'number' }, // upvotes - downvotes
```

**Deterministic vote ids.** The store's primary key is `(collection, id)` and
there are no secondary unique constraints, so enforce one-vote-per-user with
the id itself:

```ts
export function voteId(postId: string, voterId: string): string {
  return `vote:${postId}:${voterId}`
}
```

`commitDocument('vote', voteId(postId, voterId), …)` is then naturally
idempotent — a double-submit overwrites instead of double-counting. Sanitize
`voterId`: ids are URL/path-adjacent, so reject (or encode) `voterId`s
containing `:` or `/`. Session user ids from the app's auth are the source;
see §4.

**What you get for free.** The `vote` collection appears in the admin UI
(list, filters, detail) with zero extra code, and the count fields render on
the post edit form. Do not build custom admin screens for votes.

## 3. Write path → `src/voting/votes.ts`

One server function owns all vote writes. It must:

1. **Authenticate first.** `const session = await requireAuthenticated()`.
   The voter id is `session.user.id` — never a client-supplied field.
2. **Validate** `value ∈ {+1, −1}` (and the post exists + is published, if
   votes on drafts should be rejected — decide explicitly).
3. **Read the existing vote** by deterministic id.
4. **Compute the new state** (toggle semantics):
   - no existing vote → create `{ value }`
   - existing vote with the same value → **retract** (delete the vote doc)
   - existing vote with the opposite value → flip it
5. **Write the vote doc, then recount from the vote collection and write the
   cached counts** (`upvotes`/`downvotes`/`score`) to the post via
   `commitDocument`. Recount-from-source (rather than applying a delta) is
   self-healing: any drift fixes itself on the next vote.
6. **Commit directly** (`commitDocument`, not `stageWrite`). Votes are
   interactions, not content.

```ts
import { createServerFn } from '@tanstack/react-start'
import {
  commitDocument,
  deleteDocument,
  queryDocuments,
  readDocument,
  readDocumentBySlug,
  requireAuthenticated,
} from '@tanstack/cms-core/server'

export const castVote = createServerFn({ method: 'POST' })
  .validator((d: { postId: string; value: 1 | -1 }) => d)
  .handler(async ({ data }) => {
    const session = await requireAuthenticated()
    const voterId = String(session.user?.id ?? '')
    if (!voterId || /[:/]/.test(voterId)) throw new Error('Invalid voter')
    if (data.value !== 1 && data.value !== -1) throw new Error('Invalid vote')
    const post =
      readDocument('post', data.postId) ??
      readDocumentBySlug('post', data.postId)?.doc
    if (!post) throw new Error('Post not found')

    const id = voteId(data.postId, voterId)
    const existing = readDocument('vote', id)
    if (existing && Number(existing.value) === data.value) {
      deleteDocument('vote', id, { actor: voterId }) // retract
    } else {
      commitDocument(
        'vote',
        id,
        { post: data.postId, voter: voterId, value: data.value },
        { actor: voterId },
      )
    }
    // Recount from source; never trust client-supplied counts.
    const votes = queryDocuments({
      collection: 'vote',
      where: { post: data.postId },
    })
    const upvotes = votes.items.filter((v) => Number(v.doc.value) > 0).length
    const downvotes = votes.items.filter((v) => Number(v.doc.value) < 0).length
    const updated = commitDocument(
      'post',
      data.postId,
      { ...post, upvotes, downvotes, score: upvotes - downvotes },
      { actor: voterId, summary: 'Vote tally update' },
    )
    return { upvotes, downvotes, score: updated.score }
  })
```

**Atomicity gap (report it, don't hide it).** The vote write and the tally
write are separate transactions — a crash between them leaves counts stale
until the next vote (self-healing, but not atomic). If the app needs strict
atomicity, the core needs a `transact()` primitive; that belongs in the gap
report (§8), not in app code.

## 4. Permissions & abuse

- **Who can vote:** `requireAuthenticated()` by default. The voter identity
  comes from `defineCms({ auth })` — mock auth in demos, a real adapter
  (better-auth etc.) in production. Anonymous voting disables
  one-vote-per-user; only do it as an explicit product decision.
- **Who can see votes:** users see their own vote + aggregate counts (see
  §5). Nobody gets `queryDocuments({ collection: 'vote' })` unscoped — that
  leaks who voted what. Admins see everything via the admin UI.
- **Rate limiting:** the core has no rate limiter; for a public app, throttle
  `castVote` per voter (e.g. N votes/minute) at the route/server layer and
  note it in the gap report.
- **Brigading:** counts are transparent and recountable from the vote
  collection — that auditability is the mitigation the CMS gives you for
  free. Content-level moderation (hiding brigaded posts) stays a human/admin
  decision.

## 5. Read path

```ts
// What the UI needs for one post:
export function getVoteState(postId: string, voterId?: string) {
  const post = readDocument('post', postId)
  const mine = voterId ? readDocument('vote', voteId(postId, voterId)) : null
  return {
    upvotes: Number(post?.upvotes ?? 0),
    downvotes: Number(post?.downvotes ?? 0),
    score: Number(post?.score ?? 0),
    myVote: mine ? Number(mine.value) : 0, // +1, -1, or 0
  }
}

// Top posts — score is a plain number field, so this is an indexed
// filtered query with a JS sort over the filtered set:
export function getTopPosts(limit = 10) {
  return queryDocuments({
    collection: 'post',
    publishedOnly: true,
    sort: { field: 'score', dir: 'desc' },
    limit,
  })
}
```

Expose these as `createServerFn` GET handlers for the client. Never expose
raw vote documents to non-admins.

## 6. UI → `src/voting/VoteButtons.tsx`

A small component: up arrow, score, down arrow. Requirements:

- Reads initial state from the loader (`getVoteState`), then **optimistic
  updates** on click and reconciles with the `castVote` response.
- Disabled state when unauthenticated (prompt to sign in rather than failing
  silently).
- Wiring: the UI package's `/post/$id` route is package-owned. Either add voting to
  your own post route, or render `VoteButtons` wherever your app renders
  posts (list cards, top-posts page). Do not fork the UI package's route — see the
  worked example for the extension pattern. Route composition (public-only,
  admin-only, api-only) is via `cmsVirtualRoutes({ include: … })` from
  `@tanstack/cms-ui-react/virtual-routes`.
- Import UI primitives (`SiteShell`, `useCmsAuth`, …) from the `@tanstack/cms-ui-react`
  entry, not deep paths — the exports map only exposes `.`,
  `./virtual-routes`, and `./routes/*`.

## 7. MCP (one paragraph)

If the app exposes an MCP server, register `castVote`/`getTopPosts` as tools
through the same `cmsTools` registry the core uses, gated by
`verifyMcpAccess`. Agents can then vote and rank on the user's behalf with
the user's session — the same auth rules as the UI, no parallel path.

## 8. Verify

Write tests (see `src/voting/voting.test.ts` in the worked example):

- cast +1 → counts `{upvotes: 1, downvotes: 0, score: 1}`, vote doc exists
- cast +1 again → retracted, counts zeroed (toggle)
- cast +1 then −1 → flipped, `{upvotes: 0, downvotes: 1, score: -1}`
- two voters → counts accumulate; same voter can't double-vote (deterministic id)
- unauthenticated `castVote` throws
- `getTopPosts` orders by score desc
- vote docs appear in `queryDocuments({ collection: 'vote' })` (auditability)

Then write the **gap report**: every place where you reached for something
the core doesn't have (transactions, unique constraints beyond the PK, rate
limiting, aggregations like "top voters", real-time vote updates). Gaps are
the point — they're the library's roadmap, and they're why this exercise
exists. Be specific: name the primitive, the use case, and the workaround
you used.
