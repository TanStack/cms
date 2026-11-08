# WordPress vs TanStack CMS — Summit Home Services

A side-by-side build of the **same** small/medium business website — a local
HVAC + plumbing company, "Summit Home Services" — on two stacks:

- [`./wordpress`](./wordpress) — a real **WordPress 7.1.4** install (Astra theme +
  Contact Form 7) in Docker. This is the **fixed reference design**: a realistic
  SMB site (Poppins/Inter web fonts, a deep-blue `#1e3a8a` / orange `#f97316`
  theme palette). Once settled it is committed and **frozen** — never re-tuned to
  make the other side match.
- `./` (this package) — the same site reproduced natively on **TanStack CMS** (a
  TanStack Start app: `@tanstack/cms-core` + `@tanstack/cms-ui-react`). All the
  matching happens in this package's **userland** (`src/*`); the CMS core
  (`packages/*`) is never modified.

Both render the same pages: Home, Services, About, Reviews, Contact (with a
lead form), and a Blog with three posts.

## Why

Two evaluation passes:

1. **Customer-facing UI** (this pass). Can TanStack CMS reproduce the fixed
   WordPress design exactly, using only its userland configuration and
   renderers (no core changes)? See [`COMPARISON.md`](./COMPARISON.md) — short
   answer: yes.
2. **Editing experience** (next pass). How does authoring/managing content in
   `wp-admin` compare to the TanStack CMS admin at `/cms`?

## Run the WordPress side

Needs Docker. From [`./wordpress`](./wordpress):

```bash
cd wordpress
docker compose up -d db wordpress          # http://localhost:8080
# seed (idempotent — rebuilds the demo content):
docker compose run --rm --entrypoint bash wpcli /seed/seed.sh
```

- Public site: <http://localhost:8080>
- Admin: <http://localhost:8080/wp-admin> (`admin` / `admin`)

Tear down (keeps the DB volume): `docker compose down`. Wipe everything
including data: `docker compose down -v`.

## Run the TanStack CMS side

From the monorepo root (it is a workspace member):

```bash
pnpm install
pnpm --filter wp-vs-tanstack dev           # http://localhost:3020
```

- Public site: <http://localhost:3020>
- Admin: <http://localhost:3020/cms/content>

The content model is in [`src/cms.definition.ts`](./src/cms.definition.ts); the
block palette, theme, and seed in [`src/cms.config.ts`](./src/cms.config.ts);
the marketing-block renderers and site shell in
[`src/cms.renderers.tsx`](./src/cms.renderers.tsx); the public routes in
[`src/routes/`](./src/routes). Content is seeded from
[`src/seed-data.ts`](./src/seed-data.ts) — the same pages/posts as the
WordPress build, authored as native CMS blocks.

## Layout

```
wp-vs-tanstack/
  wordpress/            # Docker WordPress — the fixed reference design (frozen)
    docker-compose.yml
    seed/seed.sh        # wp-cli seed: fonts, palette, content, menu
    seed/custom.css     # Customizer "Additional CSS": web fonts + base type
    seed/content/*.html # Gutenberg page/post bodies
  src/                  # the TanStack CMS app — reproduces the reference (userland)
    cms.definition.ts
    cms.config.ts
    cms.renderers.tsx
    routes/
    seed-data.ts
  COMPARISON.md         # findings
```
