# data-ecommerce

One product model built from four sources with a single
[TanStack DB](https://tanstack.com/db) live query, in a
[TanStack Start](https://tanstack.com/start) app.

## What it demonstrates

- **Content next to other systems.** Product attributes come from a PIM,
  prices and stock from per-region services (all three mocked as Start server
  functions in `src/services.functions.ts`), and localized marketing copy from
  the CMS `productCopy` collection (`src/cms.config.ts`).
- **One collection per source** (`src/collections.ts`). The services are
  `queryCollectionOptions` collections; the CMS copy uses
  `createCmsCollectionOptions()` from `@tanstack/cms-client/db`.
- **A parameterized join.** The catalog at `/` (`src/routes/catalog.tsx`)
  joins all four on product id and filters by the selected locale and region.
  Nothing else in the app knows where a field comes from.
- **Editors stay in the loop.** Change a title in `/content` and the catalog
  picks it up on the next refetch.

## Run it

```bash
pnpm install
pnpm --filter data-ecommerce dev   # http://localhost:3022
```

The demo uses `createMockAuth()`, so you're signed in as an admin locally.

See [Data Layer with TanStack DB](../../docs/architecture/data-layer.md).
