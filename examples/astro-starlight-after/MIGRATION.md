# Astro Starlight → TanStack CMS — migration report

This app is [`../astro-starlight-before`](../astro-starlight-before) (an Astro
[Starlight](https://starlight.astro.build) docs site) ported to TanStack CMS
1.0 (`@tanstack/cms-core` + `@tanstack/cms-ui-react`). The migration has two
halves:

- **Schema** — hand-mapped in [`src/cms.definition.ts`](./src/cms.definition.ts)
  (the collections) and [`src/cms.config.ts`](./src/cms.config.ts) (the block
  palette).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-starlight.mjs`](./scripts/migrate-starlight.mjs), which
  reads the Starlight content **files off disk** (no server needed).

The general-purpose version of this workflow is the
[`astro-starlight-to-tanstack-cms` skill](../../.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md).

## Loading the content

```bash
pnpm --filter astro-starlight-after migrate:data   # regenerates src/seed-data.ts
node scripts/migrate-starlight.mjs ../astro-starlight-before --export cms-export.json
```

The example ships the documents as `defineCms({ seed })`, written into
`.data/cms.db` when the store is empty, so it runs with zero setup. For a
real site, load the export with `tanstack-cms import cms-export.json` (from
`@tanstack/cms-cli`, run in the app directory) so the content lives only in
storage. Imports skip hooks and validation, which is what the parity test
covers.

## The easy inverse of the Payload migration

The [Payload migration](../payload-after/MIGRATION.md) converts **Lexical**
JSON read from a live REST API. Starlight content is **already Markdown** in
files, so bodies carry over unchanged. The gap surface is **MDX** components
and Starlight-specific frontmatter.

## Conversion map

### Collections

| Starlight                 | TanStack CMS                         | Notes                                                       |
| ------------------------- | ------------------------------------ | ----------------------------------------------------------- |
| `docs` content collection | `page`                               | Named `page` so the docs layout and the on-page editor work |
| (old URLs)                | `redirect` (`redirectsCollection()`) | `/start/installation/` → `/docs/start/installation`, 301    |
| `autogenerate` sidebar    | `theme: { variant: 'docs' }`         | The docs layout groups pages by first slug segment          |

`page` has `publicPrefix: '/docs'`, so `createRoutes` mounts the catch-all
`/docs/$` for it and each page's URL (for the sidebar, the sitemap and the
admin's public link) is its slug under `/docs`: `/docs/start/installation`,
and `/docs` for the home page (slug `/`). It also has `admin.columns:
['slug', 'sidebarOrder', 'published']` sorted by slug.

### Frontmatter → fields

| Starlight frontmatter | Core field     | Type                    | Notes                                                              |
| --------------------- | -------------- | ----------------------- | ------------------------------------------------------------------ |
| `title`               | `title`        | `text`, required        | `titleField: 'title'`                                              |
| `description`         | `description`  | `textarea`              |                                                                    |
| (file path)           | `slug`         | nested `slug`, required | `start/installation.md` → `/start/installation`; `index.mdx` → `/` |
| `sidebar.label`       | `sidebarLabel` | `text`                  | Used by the docs sidebar                                           |
| `sidebar.order`       | `sidebarOrder` | `number`                | Used by the docs sidebar                                           |
| `draft: true`         | `published`    | `boolean`               | `published = draft !== true`                                       |
| body (Markdown/MDX)   | `blocks`       | `blocks`                | One `richText` block (`markdown` field)                            |

Document ids derive from the path: root `index` → `home`; nested files →
`start-installation`, `guides-widgets`, and so on (stable across re-runs).
Redirects use the same ids.

### MDX → Markdown

`scripts/mdx-to-markdown.mjs` drops `import`/`export` lines, turns `<Card
title>` into a `###` section and `<Aside>` into a GFM alert, and unwraps other
JSX. It is code-aware: fences and inline code (like the `` `<Card>` `` in the
home page's prose) are left alone. This source uses `Card` and `CardGrid`.

## Changes in the 1.0 revalidation

- `cms.config.ts`: added `path`, `admin.columns`/`defaultSort`, `required` on
  `title`/`slug`, `unique` on `slug`, a `markdown` field type for the richText
  block, and `redirectsCollection()` in `collections`.
- `scripts/migrate-starlight.mjs`: writes a `redirect` per published non-root
  page and takes `--export <file>`.
- `src/seed-data.ts`: regenerated — 4 redirects added, and the home page's
  Cards are now `### Get started` / `### Guides` sections instead of
  indented loose text.
- Locator routes: `slug` is a `nested: true` `slug` field instead of a
  unique `text` field (the slug is the page's locator, unique per locale),
  `publicPrefix: '/docs'` replaces `path`, and the redirects point at
  `/docs/<slug>` instead of `/p/<id>`. Moving a published page writes a
  redirect for its old URL.
- Added the parity test [`src/migration.test.ts`](./src/migration.test.ts)
  (`pnpm --filter astro-starlight-after test:lib`) with a plain
  [`vitest.config.ts`](./vitest.config.ts).

## Parity test

Against a temp `dataDir`, `src/migration.test.ts` checks:

- every document passes `schemaFor(collection)`;
- counts match the 6 files in `astro-starlight-before/src/content/docs`:
  **6 pages** (5 published; `guides/theming.md` is `draft: true`) and
  **4 redirects** (published pages except the home page);
- frontmatter, slugs, sidebar fields, and bodies survived, with no `<Card>`
  tags left in the home page's Markdown;
- `seedContent({ force: true })` and `importContent()` load 10 documents that
  `listAs`/`getAs` return, and
  `resolveRedirect('/start/installation/')` gives `/docs/start/installation`
  with status 301, while the draft's old URL has no redirect;
- each page's URL is its slug under `/docs`, `get({ locator })` finds every
  redirect target, and the home page is the collection root.

## Gap report

- **MDX components** — `Card` and `CardGrid` are flattened to Markdown. To
  restore cards, add a block type with a `component` (`defineBlock`).
- **Sidebar labels** — groups take the title-cased slug segment (`start`
  shows as "Start here", `guides` as "Guides"), not the `label`s written in
  `astro.config.mjs`; external links and badges aren't modeled.
- **Splash / hero / banners** — `template: splash`, `hero`, `banner`,
  `prev`/`next`, and `tableOfContents` aren't mapped (this source uses none).
- **Search** — Starlight's Pagefind search page has no public equivalent;
  full-text search is available in the admin, API, and MCP.
- **i18n** — not used by this source; locales would become documents with
  `locale` + `translationOf`.
- **Auth** — no `auth` is configured, so the admin works only outside
  production. Add `auth: { getUser }` before deploying.
