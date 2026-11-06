# EmDash → TanStack CMS — migration report

This app is [`../emdash-before`](../emdash-before) (a real EmDash blog on
Astro + SQLite) ported to TanStack CMS 1.0 (`@tanstack/cms-core` +
`@tanstack/cms-ui-react`). The migration has two halves:

- **Schema** — hand-mapped in [`src/cms.definition.ts`](./src/cms.definition.ts)
  (the collections) and [`src/cms.config.ts`](./src/cms.config.ts) (the block
  palette).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-emdash.mjs`](./scripts/migrate-emdash.mjs), which reads
  EmDash's `seed/seed.json` (no running EmDash needed).

The general-purpose version of this workflow is the
[`emdash-to-tanstack-cms` skill](../../.claude/skills/emdash-to-tanstack-cms/SKILL.md).

## Loading the content

```bash
pnpm --filter emdash-after migrate:data   # regenerates src/seed-data.ts
node scripts/migrate-emdash.mjs ../emdash-before/seed/seed.json --export cms-export.json
```

The example ships the documents as `defineCms({ seed })`, written into
`.data/cms.db` when the store is empty, so it runs with zero setup. For a
real site, load the export with `tanstack-cms import cms-export.json` (from
`@tanstack/cms-cli`, run in the app directory) so the content lives only in
storage. Imports skip hooks and validation, which is what the parity test
covers.

## Where this sits among the migrations

- **Like Payload**, rich text is a structured tree: EmDash's **Portable Text**
  is converted by
  [`scripts/portable-text-to-markdown.mjs`](./scripts/portable-text-to-markdown.mjs).
- **Like Starlight**, the source is read off disk: `seed/seed.json` is EmDash's
  auth-free export of the schema and the content.

## Conversion map

### Collections

| EmDash (`seed.json`)                              | TanStack CMS (`cms.definition.ts`) | Notes                                                                                                              |
| ------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `pages`                                           | `page`                             | `content` → one `richText` block; `path` → `/p/<id>`                                                               |
| `posts`                                           | `post`                             | `content` → `body`; `featured_image` → `hero`; `path` → `/post/<id>`; `admin.columns: ['categories', 'published']` |
| `bylines`                                         | `author`                           | `{ name, slug, guest }`, keyed by byline slug                                                                      |
| `taxonomies.category`                             | `post.categories`                  | `multiselect`; term slugs as values, labels as option labels                                                       |
| `taxonomies.tag`                                  | `post.tags`                        | `multiselect`                                                                                                      |
| `supports: drafts, revisions, scheduling, search` | built in                           | `publishAt`/`unpublishAt` for scheduling                                                                           |
| `menus`, `widgetAreas`, `sections`, `settings`    | —                                  | Gap report                                                                                                         |

### Fields

| EmDash field                     | Core field                                      | Notes                                                            |
| -------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| `string` (`title`, required)     | `text`, `required: true`                        |                                                                  |
| entry `slug`                     | `slug` (`type: 'slug'`, `unique: true`)         | Also the document id                                             |
| `text` (`excerpt`)               | `textarea`                                      |                                                                  |
| `image` (`featured_image`)       | `image`                                         | `$media.url` → URL string                                        |
| `portableText` (pages `content`) | `blocks` → `richText` block (`markdown`)        |                                                                  |
| `portableText` (posts `content`) | `richtext`                                      | Stores Markdown                                                  |
| entry `status`                   | `published`                                     | `status === 'published'`                                         |
| entry `bylines`                  | `authors` (`relation` → `author`, `many: true`) | Plus `author` (`text`): the names joined, shown on the post page |
| entry `taxonomies`               | `categories`, `tags` (`multiselect`)            |                                                                  |

### Portable Text → Markdown

The converter handles block styles (`normal`, `h1`–`h6`, `blockquote`),
nested lists, decorators (`strong`, `em`, `code`, `strike-through`;
`underline` becomes plain text), `markDefs` links, and `image`, `code`,
`gallery`, `table`, `callout`, `columns`, `embed`, and `cta` blocks. The demo
content uses paragraphs and `h2` headings; the converter's self-test covers
the rest.

## Changes in the 1.0 revalidation

- `cms.config.ts`: `required` titles, `slug` fields with `unique`, `richtext`
  body, `markdown` richText block field, `path` on both collections,
  `admin.columns` on posts, and the new `categories`, `tags`, `author`,
  and `authors` fields plus the `author` collection.
- `scripts/migrate-emdash.mjs`: new `taxonomy`, `bylines`, and
  `byline-names` field kinds, a `BYLINE_TARGET` collection, `--export <file>`,
  and a printout of the taxonomy terms.
- `src/seed-data.ts`: regenerated — 2 `author` documents, and posts gained
  `author`, `authors`, `categories`, and `tags`.
- Added the parity test [`src/migration.test.ts`](./src/migration.test.ts)
  (`pnpm --filter emdash-after test:lib`) with a plain
  [`vitest.config.ts`](./vitest.config.ts).

## Parity test

Against a temp `dataDir`, `src/migration.test.ts` checks:

- every document passes `schemaFor(collection)` (so every taxonomy value is
  among the options);
- counts match `emdash-before/seed/seed.json`: **1 page** (published),
  **8 posts** (7 published; `work-in-progress` is a draft), and
  **2 authors** (the site's `bylines`);
- titles, slugs, excerpts, featured images, terms, bylines, and Portable Text
  `h2` headings survived;
- `seedContent({ force: true })` and `importContent()` load 11 documents;
  `listAs(ctx, { where: { tags: 'opinion' } })` finds 4 posts; and
  `getAs` (populated by default) resolves `building-for-the-long-term`'s `authors` to
  "EmDash Editorial" and "Guest Contributor".

## Gap report

- **Taxonomy archives** — `/category/<slug>` pages need an app route. The
  source's categories have no parents, so nothing was lost by flattening here.
- **Bylines** — the built-in post page renders the `author` text credit, not
  the `authors` relation.
- **Old URLs** — EmDash serves `/posts/<slug>` and `/pages/<slug>`; no
  redirects are generated (the Starlight and WordPress migrators show the
  `redirectsCollection()` pattern).
- **Menus / widget areas / sections / settings** — the primary menu, widgets,
  and sections aren't migrated; `settings` became the theme's name and
  tagline by hand.
- **Media bytes** — `featured_image` values are remote Unsplash URLs that
  render as-is; self-hosted media would need uploading to the media library.
- **SEO** — EmDash `supports: seo`, but the seed carries no SEO data; add
  `seoField()` if needed.
- **Auth** — no `auth` is configured, so the admin works only outside
  production. Add `auth: { getUser }` before deploying.
