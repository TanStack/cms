# payload-after

The **result** of the Payload → TanStack CMS migration:
[`../payload-before`](../payload-before) (Payload v3 + SQLite + Next admin)
ported to a TanStack Start app on TanStack CMS 1.0 — the same shape as
[`../blog`](../blog).

All the app-specific code is:

- [`src/cms.definition.ts`](./src/cms.definition.ts) — the collections mapped
  from the Payload config (the schema half of the migration).
- [`src/cms.config.ts`](./src/cms.config.ts) — `defineCms(definition, …)`
  with the blocks, AI adapters, seed, and theme.
- [`src/seed-data.ts`](./src/seed-data.ts) — the Payload documents converted
  to the core document shape, Lexical → Markdown (the data half, generated).
- [`src/router.tsx`](./src/router.tsx) + [`vite.config.ts`](./vite.config.ts)
  — the standard wiring; routes come from `@tanstack/cms-ui-react` through
  `createRoutes(definition)`.
- [`src/migration.test.ts`](./src/migration.test.ts) — the parity test.

See [`MIGRATION.md`](./MIGRATION.md) for the conversion map, the parity test,
and the gap report.

## Run

```bash
pnpm install                          # from the repo root (workspace)
pnpm --filter payload-after dev       # http://localhost:3011
pnpm --filter payload-after test:lib  # parity test
```

Like Payload, the admin lives under `/admin` (`http://localhost:3011/admin/content`):
`defineCmsDefinition({ admin: { basePath: '/admin' } })` in `cms.definition.ts`,
which `createRoutes(definition)` in `vite.config.ts` mounts the admin under.

The migrated content ships as the `seed` in `cms.config.ts`, so it is written
into `.data/cms.db` on first run — no database server, no external services.
Compare against `payload-before` on :3010 to see the same content.

## Re-running the data migration

With `payload-before` running on :3010:

```bash
pnpm --filter payload-after migrate:data   # regenerates src/seed-data.ts from the live Payload API
```
