# blog-voting

The blog example plus a native Reddit/HN-style upvote/downvote feature —
the worked reference for the [`voting` skill](../../.claude/skills/voting/SKILL.md).

## What it demonstrates

- **Votes are CMS documents** (`vote` collection in `src/cms.config.ts`), not a
  side table. They get revisions, relations, admin UI, and audit for free.
- **One vote per user** enforced by the deterministic id
  `vote:<postId>:<voterId>` — the store's `(collection, id)` primary key is
  the uniqueness constraint.
- **Toggle semantics**: same vote retracts, opposite vote flips
  (`src/voting/votes.ts`).
- **Cached tallies** (`upvotes`/`downvotes`/`score` on `post`), recomputed
  from the vote collection after every write — never trusted from the client.
- **Indexed reads**: `getTopPosts` sorts by the `score` number field through
  the core's indexed `queryDocuments`.
- **Extension without forking**: the `/top` page (`src/routes/top.tsx`) is
  added via `cmsVirtualRoutes({ children })` in `vite.config.ts`. No core
  route was modified.
- **Auth**: `castVote` requires authentication; the voter id comes from the
  session, never from client input.

## Run it

```bash
pnpm --filter blog-voting dev   # http://localhost:3004/top
pnpm --filter blog-voting test  # 8 voting tests
```

## Putting voting on the post page

The core's `/post/$id` route is package-owned. Options, in order of
preference:

1. **Render `VoteButtons` in your own post UI** (list cards, `/top`, custom
   pages) — no core changes needed. This is what `/top` does.
2. **Replace the core post route** with an app-owned `/post/$id` that adds
   voting. There is currently no supported "override one core route"
   mechanism (see gap report) — you would stop using the core's route entry
   and supply your own.

## Gap report (from building this)

Things the core doesn't have yet, found by following the skill:

1. **No `transact()` primitive.** The vote write and the tally write are
   separate transactions — a crash between them leaves counts stale until
   the next vote. Workaround used: deterministic ids (idempotent writes) +
   recount-from-source (self-healing). Strict atomicity needs a core
   transaction API.
2. **No unique constraints beyond the PK.** One-vote-per-user works via the
   id trick, but "unique slug" / "unique email" style constraints can't be
   expressed. Same class of gap.
3. **No aggregation queries.** "Total votes today", "top voters", "votes per
   post histogram" all require scanning via `queryDocuments`. The cached
   `score` field covers per-doc ranking; global aggregates don't scale.
4. **No rate limiting.** Throttling `castVote` per voter is app/route-layer
   work; the core offers no primitive.
5. **No core-route override mechanism.** `cmsVirtualRoutes({ children })`
   only appends. Replacing `/post/$id` with a voting-enabled version has no
   clean path — real apps will hit this for any feature that lives on a
   core-owned page.
6. **Deep imports aren't exported.** `@tanstack/cms-core/components/*` is
   not in the exports map; UI primitives must come from the main entry.
   (Worked around; the skill now says so.)
7. **Virtual child-route paths are relative to `src/routes`.**
   `route('/top', './routes/top.tsx')` resolves to `src/routes/routes/top.tsx`;
   it must be `./top.tsx`. A docs papercut, not a code gap.
