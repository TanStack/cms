# blog-voting

The blog example plus a native Reddit/HN-style upvote/downvote feature —
the worked reference for the [`voting` skill](../../.claude/skills/voting/SKILL.md).

## What it demonstrates

- **Votes are CMS documents** (`vote` collection in `src/cms.config.ts`), not a
  side table. They get revisions, relations, admin UI, and audit for free.
- **One vote per user** enforced by the deterministic id
  `vote:<postId>:<voterId>` — the store's `(collection, id)` key makes a
  double-submit overwrite instead of double-counting.
- **Toggle semantics**: same vote retracts, opposite vote flips
  (`src/voting/votes.ts`).
- **Cached tallies** (`upvotes`/`downvotes`/`score` on `post`), recomputed
  from the vote collection after every write — never trusted from the client.
- **Indexed reads**: `getTopPosts` sorts published posts by the `score`
  number field through `listAs`.
- **Extension without forking**: the `/top` page (`src/routes/top.tsx`) is
  added via `createRoutes(definition, { custom })` in `vite.config.ts`. No package
  route was modified.
- **Auth**: `castVote` requires authentication (`requireAuthenticated()`);
  the voter id comes from the session, never from client input. The demo uses
  `createMockAuth()` from `@tanstack/cms-ui-react`.

All store calls (`getAs`, `listAs`, `commitDocument`, `deleteDocument`) are
async in 1.0 and awaited. The vote and tally writes read the stored row with
`getAs(ctx, { …, staged: false })`, because `getAs` in an edit context
otherwise returns the working copy.

## Run it

```bash
pnpm --filter blog-voting dev   # http://localhost:3004/top
pnpm --filter blog-voting test  # 8 voting tests
```

## Putting voting on the post page

The built-in `/post/$id` route comes from `@tanstack/cms-ui-react`. Options,
in order of preference:

1. **Render `VoteButtons` in your own pages** (list cards, `/top`, custom
   pages) — no package changes needed. This is what `/top` does.
2. **Replace the built-in post route** with
   `createRoutes(definition, { public: { post: './post.$id.tsx' } })`. The file is
   relative to `src/routes` and must call `createFileRoute('/post/$id')`;
   start from the package's `routes/post.$id.tsx` and add the buttons.

## Gap report (from building this)

Things TanStack CMS 1.0 doesn't provide, found by following the skill:

1. **No composable transactions across document writes.** `commitDocument`
   and `deleteDocument` each run their own storage transaction, so the vote
   write and the tally write are separate — a crash between them leaves counts
   stale until the next vote. `getStorage().transaction()` exists, but the
   document primitives can't join it. Workaround: deterministic ids
   (idempotent writes) + recount-from-source (self-healing).
2. **No composite uniqueness.** Field `unique: true` covers single fields
   (slugs, emails); "one vote per (post, voter)" still relies on the id.
3. **No aggregation queries.** "Total votes today", "top voters", or a
   histogram mean scanning with `listAs`. The cached `score` field
   covers per-post ranking.
4. **No app-defined rate-limit buckets.** `rateLimit()` from
   `@tanstack/cms-core/server` has fixed buckets (`ai`, `upload`, `mcp`,
   `auth`); throttling `castVote` per voter is app or proxy work.
5. **Concurrent tallies race.** Two votes on one post can each recount before
   the other's write; `commitDocument`'s `expectedRevision` option can turn
   that into a retryable conflict (not used here).
6. **Child-route paths are relative to `src/routes`.**
   `route('/top', './top.tsx')` — not `./routes/top.tsx`. A docs papercut.

Resolved since the first version of this example: field-level `unique`
constraints, a core rate limiter (for its own buckets), route overrides
(`createRoutes(definition, { public: { post } })`), and app-defined operations / MCP tools via
`defineOp({ agent })` in `defineCms({ ops })`.
