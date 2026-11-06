# Payload → TanStack CMS — migration report

This app is [`../payload-before`](../payload-before) (Payload v3 + SQLite)
ported to TanStack CMS 1.0 (`@tanstack/cms-core` + `@tanstack/cms-ui-react`).
The migration has two halves:

- **Schema** — hand-mapped in [`src/cms.definition.ts`](./src/cms.definition.ts)
  (the collections) and [`src/cms.config.ts`](./src/cms.config.ts) (the block
  palette).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-from-payload.mjs`](./scripts/migrate-from-payload.mjs),
  which reads the running Payload app's REST API and converts Lexical with
  [`scripts/lexical-to-markdown.mjs`](./scripts/lexical-to-markdown.mjs).

The general-purpose version of this workflow is the
[`payload-to-tanstack-cms` skill](../../.claude/skills/payload-to-tanstack-cms/SKILL.md).

## Loading the content

The example ships the migrated documents as `defineCms({ seed })`, so a fresh
checkout runs with no database setup: the seed is written into `.data/cms.db`
when the store is empty. Re-run the data step with `payload-before` on :3010:

```bash
pnpm --filter payload-after migrate:data   # regenerates src/seed-data.ts
```

For a real site, load the content with `tanstack-cms import` instead, so it
lives only in storage and not in `cms.config.ts` (which the browser also
loads). The skill's `migrate-data.mjs` takes `--export cms-export.json` and
writes a `tanstack-cms-export` file for `tanstack-cms import cms-export.json`.
Imports skip hooks and validation, which is what the parity test below covers.

## Conversion map

### Collections

| Payload (`payload-before`) | TanStack CMS (`cms.definition.ts`)   | Notes                                                         |
| -------------------------- | ------------------------------------ | ------------------------------------------------------------- |
| `pages`                    | `page`                               | `useAsTitle` → `titleField`; `path` → `/` or `/p/<id>`        |
| `posts`                    | `post`                               | `path` → `/post/<id>`                                         |
| `admin.defaultColumns`     | `admin.columns`                      | `['slug', 'published']`, `['author', 'published']`            |
| `access.read: () => true`  | (default)                            | Published content is public; drafts need `content.read`       |
| `media` upload collection  | media library + `image` fields       | Not a content collection                                      |
| `users` auth collection    | `auth.getUser` (not configured here) | Without `auth`, dev runs as a local admin; see gaps           |
| admin at `/admin`          | `admin: { basePath: '/admin' }`      | In `defineCmsDefinition`; `createRoutes(definition)` reads it |

### Fields

| Payload field                      | Core field                        | Notes                                                        |
| ---------------------------------- | --------------------------------- | ------------------------------------------------------------ |
| `text` (`required`, `unique`)      | `text` (`required`, `unique`)     | `pages.slug` keeps `required`, `unique`, and its description |
| `textarea`                         | `textarea`                        |                                                              |
| `checkbox` (`defaultValue: false`) | `boolean` (`defaultValue: false`) |                                                              |
| `upload` (`relationTo: 'media'`)   | `image`                           | Media URL string; `''` when unset                            |
| `richText` (flat, `posts.body`)    | `richtext`                        | Stores Markdown                                              |
| `richText` (in a block)            | `richText` block, `markdown`      | `required` carries over                                      |
| `blocks`                           | `blocks`                          |                                                              |

### Blocks (`pages.layout` → `page.blocks`)

| Payload block | Core block | Fields                                      |
| ------------- | ---------- | ------------------------------------------- |
| `hero`        | `hero`     | `heading` (required), `subheading`, `image` |
| `richText`    | `richText` | Lexical `content` → `markdown` (required)   |
| `image`       | `image`    | `image` (required), `caption`               |
| `cta`         | `cta`      | `heading`, `label`, `href`                  |

### Lexical → Markdown

`lexical-to-markdown.mjs` handles paragraphs, headings, quotes, nested lists,
horizontal rules, tables (GFM), code blocks, uploads, inline bold/italic/
strikethrough/code, line breaks, links, and Payload block nodes (`banner`/
`callout`, `code`, `mediaBlock`, `columns`, `cta`). Unknown nodes degrade to
their text. The source content uses headings, paragraphs, and inline marks.

## Changes in the 1.0 revalidation

- `cms.config.ts`: `required`, `unique`, `defaultValue`, and the slug
  description now carry over from Payload; `posts.body` uses `richtext`; the
  richText block uses a `markdown` field; collections gained `path` (sitemap
  and "View" links) and `admin.columns` (from `defaultColumns`). The seed is
  unchanged.
- Added the parity test [`src/migration.test.ts`](./src/migration.test.ts)
  (`pnpm --filter payload-after test:lib`) with a plain
  [`vitest.config.ts`](./vitest.config.ts).

## Parity test

Against a temp `dataDir`, `src/migration.test.ts` checks:

- every migrated document passes `schemaFor(collection)`;
- counts match `payload-before/src/seed.ts`: **2 pages** (1 published) and
  **2 posts** (1 published); `users` and `media` aren't content;
- titles, slugs, authors, the home page's hero + richText blocks, and a
  Lexical heading + paragraph converted to Markdown;
- `seedContent({ force: true })` writes 4 documents that `queryDocuments`
  returns with the right published counts, and `importContent()` of the same
  documents as a CMS export creates 4 documents readable with `readDocument`.

## Gap report

- **Users and auth** — Payload's `users` (and password hashes) don't migrate.
  No `auth` is configured, so the admin works only outside production; add
  `auth: { getUser }` with your identity provider before deploying.
- **Media bytes** — the source has no uploads, so `hero`/`image` fields are
  `''`. Real content needs its files uploaded to the media library and
  references rewritten to `/api/media/<id>`.
- **Data loading** — the example script writes the seed only; use the skill's
  `migrate-data.mjs --export` for `tanstack-cms import`.
- **Not exercised by this source** — hooks, access functions beyond
  `read: () => true`, relationships, localization, and globals. The skill
  documents their 1.0 mappings.
