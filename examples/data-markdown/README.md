# data-markdown

Markdown files as a [TanStack DB](https://tanstack.com/db) collection in a
[TanStack Start](https://tanstack.com/start) app. No database and no CMS store:
the files are the data.

## What it demonstrates

- **Files in, typed documents out.** `content/posts/*.md` are read by
  `loadMarkdownDir()` from `@tanstack/cms-api/markdown`. The file name is the
  id, the frontmatter becomes fields, and the rest is `body`.
- **A Start server function as the loader.** `src/docs.functions.ts` reads the
  directory on the server; the client never touches `node:fs`.
- **One query collection, many live queries.** `src/collections.ts` wraps the
  server function in a `queryCollectionOptions` collection. The index filters
  to `published` posts and sorts by date, and the detail page looks a post up
  by id, both with `useLiveQuery`.

## Run it

```bash
pnpm install
pnpm --filter data-markdown dev   # http://localhost:3020
```

Add or edit a file in `content/posts/` and reload. `draft-post.md` has
`published: false`, so it stays off the index.

See [Data Layer with TanStack DB](../../docs/architecture/data-layer.md).
