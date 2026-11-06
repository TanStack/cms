# db-sqlite

A CMS collection as a live, writable [TanStack DB](https://tanstack.com/db)
collection in a [TanStack Start](https://tanstack.com/start) app.

## What it demonstrates

- **The CMS as a data source.** `src/cms.config.ts` defines a `product`
  collection stored in SQLite (the default store), seeded on first run.
- **`createCmsCollectionOptions()`** from `@tanstack/cms-client/db` turns it
  into a TanStack DB collection (`src/collections.ts`). Reads go through the
  versioned HTTP API; inserts, updates, and deletes go through `save`
  (with `create: true` for a new document) and `deleteDoc`, so validation, revisions, and access checks
  still apply.
- **Optimistic UI.** The storefront at `/` (`src/routes/home.tsx`) is a
  `useLiveQuery` table. Stock buttons, delete, and "Add product" mutate the
  collection directly and show the change before the server confirms it.
- **Admin and app side by side.** `createRoutes(definition, { public: false })`
  mounts the CMS admin and API but not the public pages, so the app owns `/`.
  Edits made in `/content` show up on `/` within the 4-second refetch interval.

## Run it

```bash
pnpm install
pnpm --filter db-sqlite dev   # http://localhost:3021
```

The demo uses `createMockAuth()`, so you're signed in as an admin locally.

See [Data Layer with TanStack DB](../../docs/architecture/data-layer.md).
