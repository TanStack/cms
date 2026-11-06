# db-markdown

Markdown files as a read-only CMS collection (`createMarkdownStorage()`) and a
[TanStack DB](https://tanstack.com/db) collection in a
[TanStack Start](https://tanstack.com/start) app. No database required:
the `.md` files on disk are the CMS store.

## What it demonstrates

- **Files in, typed CMS documents out.** `src/cms.config.ts` mounts
  `content/posts/*.md` as a read-only `post` collection via `createMarkdownStorage({ dir })`
  from `@tanstack/cms-core/storage`. The file name is the id, the YAML frontmatter
  becomes fields, and the Markdown body becomes `body`. (For standalone file reading
  outside a CMS collection, `@tanstack/cms-api/markdown` also exports `loadMarkdownDir()`.)
- **A Start server function as the loader.** `src/docs.functions.ts` queries the
  collection on the server with `listAs(publicContext(), { collection: 'post', limit: 500, cursor })`
  from `@tanstack/cms-core/server`, paging with `nextCursor`, so only published posts leave the server;
  the client never touches `node:fs`.
- **One query collection, many live queries.** `src/collections.ts` wraps the
  server function in a `queryCollectionOptions` collection. The index filters
  to `published` posts and sorts by date, and the detail page looks a post up
  by id, both with `useLiveQuery`.

## Run it

```bash
pnpm install
pnpm --filter db-markdown dev   # http://localhost:3020
```

Add or edit a file in `content/posts/` and reload. `draft-post.md` has
`published: false`, so the public read never returns it.

See [Data Layer with TanStack DB](../../docs/architecture/data-layer.md).
