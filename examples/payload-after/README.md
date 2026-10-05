# payload-after

The **result** of the Payload → TanStack CMS migration: [`../payload-before`](../payload-before)
(Payload v3 + SQLite + Next admin) ported to a thin [`@tanstack-cms/core`](../../packages/core)
consumer — the same shape as [`../blog`](../blog).

All the app-specific code is:

- [`src/cms.config.ts`](./src/cms.config.ts) — the collections/blocks mapped from
  the Payload config (the schema half of the migration).
- [`src/seed-data.ts`](./src/seed-data.ts) — the Payload documents converted to
  the core store shape, Lexical → markdown (the data half, generated).
- [`src/router.tsx`](./src/router.tsx) + [`vite.config.ts`](./vite.config.ts) —
  the standard wiring; routes come from `@tanstack-cms/core`.

See [`MIGRATION.md`](./MIGRATION.md) for the full conversion map and gap report.

## Run

```bash
pnpm install        # from the repo root (workspace)
pnpm --filter payload-after dev     # http://localhost:3011
```

The migrated content ships as the `seed` in `cms.config.ts`, so it regenerates
into `.data/cms.json` on first run — no database, no external services. Compare
against `payload-before` on :3010 to see the same content, now served by the
agent-native TanStack CMS (admin, block editor, public renderer, review queue,
MCP/WebMCP).

## Re-running the data migration

With `payload-before` running on :3010:

```bash
pnpm migrate:data   # regenerates src/seed-data.ts from the live Payload API
```
