---
name: voting
description: Build a native upvote/downvote (voting) feature on a TanStack CMS 1.0 (@tanstack/cms-core) app. Use when the user asks to add voting, likes, reactions, upvotes, "hacker news style" ranking, or "reddit style" scores to posts or any collection. Produces schema additions, a vote write path with one-vote-per-user semantics, indexed read paths (counts, top-N), a vote UI component, and tests — all native to the CMS (collections, get/list reads, revisions) rather than a bolted-on plugin.
---

# Voting on TanStack CMS

Add Reddit/HN-style upvote/downvote voting to a TanStack CMS app. The worked
reference for everything below is
[`examples/blog-voting`](../../../examples/blog-voting): the blog example plus
`src/cms.definition.ts` (the `vote` collection + count fields), `src/voting/`
(the write/read paths, component, and tests), and `src/routes/top.tsx`. When
in doubt, read that.

The core idea: **votes are CMS documents, not a side table.** A WordPress
plugin would bolt on its own tables, admin screens, and audit. Here the
feature is native — votes live in a collection (so they get revisions,
relations, admin UI, and access rules for free), counts are schema fields (so
they sort and filter through the indexed read path), and the write path is a
server function composed from the same store primitives the admin uses.

All store functions from `@tanstack/cms-core/server` are **async** —
`await` every `getAs`, `listAs`, `commitDocument`, and `deleteDocument`. Every read takes an access context: `publicContext()` for
what a visitor may see (published posts), and a named
`systemContext(reason)` for the server-owned vote records. Reads that feed a
write (the existing vote, the post whose tally you commit) pass
`staged: false` to `getAs`, which returns the stored row; without it, `getAs`
in a system (edit) context returns the working copy, with any staged changes
overlaid.

## 0. Prerequisites

- A TanStack CMS app (`cms.definition.ts` + `cms.config.ts` +
  `createRoutes(definition)`), e.g. a copy of
  [`examples/blog`](../../../examples/blog).
- An `auth` config (`createMockAuth()` from `@tanstack/cms-ui-react` for
  demos, `auth: { getUser }` in production) so votes have a voter.
- Decide **what is votable** (posts? comments? pages?) and **who can vote**
  (authenticated users only is the default; see §4). One votable collection
  keeps this simple; repeat §2–§3 per collection for more.

## 1. Design decisions (make these explicit before coding)

| Decision          | Recommended default                                                   | Why                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vote granularity  | +1 / −1 (up/down)                                                     | Likes-only is a degenerate case: omit `downvotes` and the down button                                                                                                              |
| One vote per user | Deterministic vote id (see §2)                                        | The `(collection, id)` key makes double-votes overwrite; field `unique` is per single field, so it can't express "(post, voter)" without a synthetic key field                     |
| Toggle semantics  | Clicking the active vote retracts it; clicking the opposite flips it  | Matches user expectations from Reddit/HN                                                                                                                                           |
| Counts            | Cached `upvotes`/`downvotes`/`score` number fields on the votable doc | Keeps reads cheap and sortable; recomputed from votes, never trusted from the client                                                                                               |
| Review queue?     | **No.** Votes commit directly                                         | The review queue is for _content_ awaiting human approval. Votes are user interactions; the vote documents themselves are the audit trail (revisions give you who-voted-what-when) |
| Anonymous votes   | Not by default                                                        | Anonymous voting invites brigading and can't do one-vote-per-user. If the product needs it, say so explicitly and accept the tradeoffs (§4)                                        |

## 2. Model the schema → `src/cms.definition.ts`

Add a `vote` collection to the definition's `collections` array (in a one-file
app, `defineCms({ collections })` in `cms.config.ts`) and count fields on the
votable collection:

```ts
defineCollection({
  name: 'vote',
  label: 'Votes',
  titleField: 'id', // votes have no human title; the id is descriptive
  // Narrow the HTTP API, MCP, and admin to admins. Server functions that
  // call commitDocument directly aren't affected.
  access: { read: ['admin'], write: ['admin'] },
  fields: [
    { name: 'post', label: 'Post', type: 'relation', collection: 'post' },
    { name: 'voter', label: 'Voter', type: 'text' },   // session user id — never client input
    { name: 'value', label: 'Value', type: 'number', min: -1, max: 1 }, // +1 or -1
  ],
}),
```

And on `post`, add:

```ts
{ name: 'upvotes', label: 'Upvotes', type: 'number', index: true },
{ name: 'downvotes', label: 'Downvotes', type: 'number' },
{ name: 'score', label: 'Score', type: 'number', index: true }, // upvotes - downvotes
```

Vote documents are never `published`, so they don't appear in the public
read paths (`get` and `list`); `access.read`
then keeps them out of non-admin API and MCP reads.

**Deterministic vote ids.** Enforce one-vote-per-user with the id itself:

```ts
export function voteId(postId: string, voterId: string): string {
  return `vote:${postId}:${voterId}`
}
```

`commitDocument('vote', voteId(postId, voterId), …)` is then naturally
idempotent — a double-submit overwrites instead of double-counting. Sanitize
both ids: reject (or encode) values containing `:` or `/`. Session user ids
from the app's auth are the source; see §4.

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

Keep the logic in a plain async function (`castVoteForVoter`) so tests can
call it without HTTP, and wrap it in a server function:

```ts
import { createServerFn } from '@tanstack/react-start'
import {
  commitDocument,
  deleteDocument,
  getAs,
  listAs,
  publicContext,
  requireAuthenticated,
  systemContext,
} from '@tanstack/cms-core/server'

// Votes and the cached tallies are maintained by the server, not the voter.
const VOTES = systemContext('voting: votes and tallies are server-owned')

// The stored row, for a read that feeds a write.
async function stored(collection: string, id: string) {
  return (
    (await getAs(VOTES, { collection, id, staged: false, populate: false }))
      ?.doc ?? null
  )
}

export async function castVoteForVoter(
  postId: string,
  value: 1 | -1,
  voterId: string,
) {
  if (value !== 1 && value !== -1) throw new Error('Invalid vote')
  // Voters only ever see published posts.
  const visible = await getAs(publicContext(), {
    collection: 'post',
    id: postId,
    populate: false,
  })
  if (!visible) {
    throw new Error('Post not found')
  }

  const id = voteId(postId, voterId)
  const existing = await stored('vote', id)
  if (existing && Number(existing.value) === value) {
    await deleteDocument('vote', id, { actor: voterId }) // retract
  } else {
    await commitDocument(
      'vote',
      id,
      { post: postId, voter: voterId, value },
      { actor: voterId },
    )
  }
  // Recount from source; never trust client-supplied counts. A list page
  // holds at most 500 documents, so page through every vote.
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
      if (Number(v.doc.value) > 0) upvotes++
      else if (Number(v.doc.value) < 0) downvotes++
    }
    cursor = votes.nextCursor
  } while (cursor)
  // Re-read the stored post: a public read may leave out fields the commit
  // would then drop.
  const post = await stored('post', postId)
  await commitDocument(
    'post',
    postId,
    { ...post, upvotes, downvotes, score: upvotes - downvotes },
    { actor: voterId, summary: 'Vote tally update' },
  )
  return { upvotes, downvotes, score: upvotes - downvotes }
}

export const castVote = createServerFn({ method: 'POST' })
  .validator((d: { postId: string; value: 1 | -1 }) => d)
  .handler(async ({ data }) => {
    const session = await requireAuthenticated()
    return castVoteForVoter(
      data.postId,
      data.value,
      String(session.user?.id ?? ''),
    )
  })
```

The worked example reads the post with
`getAs(publicContext(), { collection: 'post', id: postId })`, then
`{ locator: postId }` (the slug) when no post has that id, so links using
either form work.

**Atomicity gap (report it, don't hide it).** `commitDocument` and
`deleteDocument` each run in their own storage transaction, so the vote write
and the tally write are two transactions — a crash between them leaves counts
stale until the next vote (self-healing, but not atomic). The storage adapter
exposes `getStorage().transaction(fn)`, but the document primitives don't
accept a transaction, and writing raw rows inside one skips validation,
revisions, and hooks. Don't work around it in app code; put it in the gap
report (§8). Concurrent votes on the same post can also race the tally
(last write wins with a slightly stale recount); `commitDocument`'s
`expectedRevision` option turns that into a conflict error you can retry.

## 4. Permissions & abuse

- **Who can vote:** `requireAuthenticated()` by default. The voter identity
  comes from `defineCms({ auth })`. Anonymous voting disables
  one-vote-per-user; only do it as an explicit product decision.
- **Who can see votes:** users see their own vote + aggregate counts (see
  §5). The `vote` collection's `access` rules (§2) keep raw votes out of the
  HTTP API and MCP for non-admins; never return raw vote documents from your
  own server functions either.
- **Rate limiting:** `rateLimit(bucket, request, session)` from
  `@tanstack/cms-core/server` is the core's limiter, but its buckets are fixed
  (`ai`, `upload`, `mcp`, `auth`) — reusing one for votes would share that
  bucket's budget. For a public app, throttle `castVote` per voter at the
  route/server layer (or a reverse proxy) and note it in the gap report.
- **Brigading:** counts are transparent and recountable from the vote
  collection — that auditability is the mitigation the CMS gives you for
  free. Content-level moderation (hiding brigaded posts) stays a human/admin
  decision.

## 5. Read path

```ts
// What the UI needs for one post:
export async function getVoteState(postId: string, voterId?: string) {
  const post = (
    await getAs(publicContext(), {
      collection: 'post',
      id: postId,
      populate: false,
    })
  )?.doc
  const mine = voterId ? await stored('vote', voteId(postId, voterId)) : null
  return {
    upvotes: Number(post?.upvotes ?? 0),
    downvotes: Number(post?.downvotes ?? 0),
    score: Number(post?.score ?? 0),
    myVote: mine ? Number(mine.value) : 0, // +1, -1, or 0
  }
}

// Top posts — score is an indexed number field:
export async function getTopPosts(limit = 10) {
  return listAs(publicContext(), {
    collection: 'post',
    sort: { field: 'score', dir: 'desc' },
    limit,
    populate: false,
  })
}
```

Expose these as `createServerFn({ method: 'GET' })` handlers for the client.

## 6. UI → `src/voting/VoteButtons.tsx`

A small component: up arrow, score, down arrow. Requirements:

- Reads initial state from the loader (`getVoteState`), then **optimistic
  updates** on click and reconciles with the `castVote` response.
- Disabled state when unauthenticated (prompt to sign in rather than failing
  silently); `useCmsAuth()` from `@tanstack/cms-ui-react` says who's signed in.
- Wiring, in order of preference:
  1. Render `VoteButtons` in app-owned pages (list cards, a top-posts page)
     added with `createRoutes(definition, { custom: [route('/top', './top.tsx')] })`
     — child paths are relative to `src/routes`. This is what the worked
     example does.
  2. **Replace the built-in post page**: `createRoutes(definition, { public: { post: './post.$id.tsx' } })`
     swaps in your own file (relative to `src/routes`); it must call
     `createFileRoute('/post/$id')`. Start from the package's
     `routes/post.$id.tsx` and add the buttons.
     Don't fork the UI package.
- Import admin and auth primitives (`useCmsAuth`, `AdminShell`, …) from
  `@tanstack/cms-ui-react` and public-site primitives (`SiteShell`,
  `BlocksView`, `InteractivePostContent`, …) from `@tanstack/cms-ui-react/site`
  — the exports map exposes `.`, `./site`, `./virtual-routes`, `./vite`,
  `./routes/*`, and `./styles.css`.

## 7. MCP

Agents can read `post` scores through the standard tools, and you can expose
voting as a first-class operation and MCP/WebMCP/content-agent tool with
`defineOp({ name: 'cast_vote', access: 'content.write', agent: { kind: 'write' }, input, run })`
in `defineCms(definition, { ops })` (where `ctx.session.user?.id` provides the authenticated
voter id). Alternatively, keep `castVote` as a Start server function for the UI
only, or serve a custom MCP endpoint that checks `verifyMcpAccess(request)` from
`@tanstack/cms-core/server` and calls `castVoteForVoter` with the resolved
session's user id.

## 8. Verify

Write tests (see `src/voting/voting.test.ts` in the worked example — it uses
a temp `dataDir` per test via `defineCms({ dataDir, collections: [...] })` and
`closeStore()` in `afterEach`):

- cast +1 → counts `{upvotes: 1, downvotes: 0, score: 1}`, vote doc exists
- cast +1 again → retracted, counts zeroed (toggle)
- cast +1 then −1 → flipped, `{upvotes: 0, downvotes: 1, score: -1}`
- two voters → counts accumulate; same voter can't double-vote (deterministic id)
- invalid value / unknown post / malformed voter id throw
- `getVoteState` reports the caller's own vote
- `getTopPosts` orders by score desc
- vote docs appear in `listAs(VOTES, { collection: 'vote' })` (auditability)

Then write the **gap report**: every place where you reached for something
the core doesn't have. Known ones in 1.0: composable transactions across
document writes, composite uniqueness, aggregation queries ("top voters",
"votes today" mean scanning with `listAs`), and app-defined rate-limit
buckets. Be specific: name the primitive, the use case, and the workaround you
used.
