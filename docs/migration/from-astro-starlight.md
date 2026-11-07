---
title: From Astro Starlight
id: from-astro-starlight
order: 3
description: "Migrate an Astro Starlight documentation site to TanStack CMS: architectural differences, the frontmatter mapping, the docs layout and sidebar, MDX flattening, redirects for old URLs, loading content with tanstack-cms import, parity tests, and the remaining gaps."
keywords:
  - tanstack cms
  - astro starlight migration
  - mdx to markdown
  - docs cms
  - astro-starlight-to-tanstack-cms
  - starlight vs tanstack cms
---

This guide ports an **Astro Starlight** documentation site onto TanStack CMS (`@tanstack/cms-core`, `@tanstack/cms-api`, and `@tanstack/cms-ui-react`).

- **Agent skill**: [`.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md)
- **Worked example**: [`examples/astro-starlight-before`](https://github.com/TanStack/tanstack-cms/blob/main/examples/astro-starlight-before) (`:3012`) → [`examples/astro-starlight-after`](https://github.com/TanStack/tanstack-cms/blob/main/examples/astro-starlight-after) (`:3013`), with its [`MIGRATION.md`](https://github.com/TanStack/tanstack-cms/blob/main/examples/astro-starlight-after/MIGRATION.md) and parity test `src/migration.test.ts`

## Architectural Differences

Where the [Payload migration](./from-payload) converts Lexical JSON, Starlight content is already Markdown on disk (`src/content/docs/**/*.{md,mdx}`). The shift is from a static site generator to a live CMS:

| Layer | Astro Starlight | TanStack CMS |
|---|---|---|
| **Runtime** | Build-time static site; every edit is a commit and a rebuild | A TanStack Start server; edits publish immediately, or through the review queue |
| **Storage** | `.md`/`.mdx` files in git | A `StorageAdapter` (embedded Postgres via PGlite by default, `createPostgresStorage()` for production), with a revision per commit |
| **Schema** | Content collections with `docsSchema()` frontmatter | `defineCms({ collections, blockTypes })` with `theme: { variant: 'docs' }` |
| **Components** | MDX with compile-time JSX (`<Card>`, `<Aside>`, `<Tabs>`) | Markdown plus typed blocks; custom blocks get a React renderer from the app's renderers module |
| **Navigation** | `sidebar` config or `autogenerate` | The docs layout builds the sidebar from the `page` collection: grouped by the first slug segment, ordered by `sidebarOrder`, labelled by `sidebarLabel` |
| **Authoring** | A code editor and pull requests | The admin (`/content`, `/edit/page/$id`), on-page editing, and agents through MCP, all staged for review where needed |
| **URLs** | `/start/installation/` | `/docs/start/installation` (the slug under the collection's `publicPrefix`), with a `redirect` document for every old URL |

## Pros & Cons of Migrating

### Pros

- **Editing without git.** Writers, PMs, and support engineers edit in the browser, with drafts, revisions, and a review queue.
- **No rich-text conversion.** Markdown bodies, code fences, and GFM tables carry over unchanged.
- **The sidebar survives.** An `autogenerate` sidebar maps onto the docs layout's slug grouping and `sidebarOrder`.
- **Old links keep working.** The migrator writes a `redirect` per page; the catch-all route answers with a 301.
- **Agent maintenance.** MCP clients can audit and update docs, and their writes wait in `/review`.

### Cons & Tradeoffs

- **MDX components become data.** Components are flattened to Markdown (Aside → GFM alert, Card → titled section) or need a custom block type.
- **A server instead of static hosting.** The site runs as a Node server with storage, not a folder on a CDN.
- **No public search page.** Full-text search is available in the admin, the API, and MCP, but Starlight's Pagefind search UI has no built-in public equivalent.

## The 1.0 Mapping

| Starlight | TanStack CMS | Notes |
|---|---|---|
| `docs` collection | `page` collection with `blocks` | Named `page` so `/p/$id`, the docs layout, and the on-page editor work |
| `title` | `title` (`text`, `required: true`) | `titleField: 'title'` |
| `description` | `description` (`textarea`) | Or a `seoField()` group |
| File path | `slug` (`slug`, `nested: true`) | `index.mdx` → `/`; `start/installation.md` → `/start/installation` |
| `sidebar.label` / `sidebar.order` | `sidebarLabel` (`text`) / `sidebarOrder` (`number`) | Read by the docs sidebar |
| `sidebar.badge` | `text` or `select` | Stored, not rendered by the built-in sidebar |
| `draft: true` | `published: false` | `published = draft !== true` |
| `lastUpdated` | `date` | Optional |
| Extended frontmatter | `select`, `multiselect`, `date`, `url`, `json`, … | Zod `enum` → `select` |
| Body | `blocks: [{ _type: 'richText', markdown }]` | Or typed blocks from `mdxToBlocks()` |
| Old URL | `redirect` doc `{ from, to, permanent: true }` | `redirectsCollection()` |
| (public URL) | `publicPrefix: '/docs'` | The slug under the prefix; `createRoutes` mounts `/docs/$`, and the sitemap lists it |

Document ids derive from the file path: root `index.{md,mdx}` becomes `home` (slug `/`), and `start/installation.md` becomes `start-installation`.

## 1. Configure the `page` Collection and the Docs Theme

```typescript validate=type
import { defineCms, defineCollection, redirectsCollection } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'page',
      label: 'Docs',
      titleField: 'title',
      summaryField: 'description',
      // Served at /docs/<slug> by the catch-all createRoutes mounts.
      publicPrefix: '/docs',
      admin: {
        columns: ['slug', 'sidebarOrder', 'published'],
        defaultSort: { field: 'slug' },
      },
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'description', label: 'Description', type: 'textarea' },
        { name: 'slug', label: 'Slug', type: 'slug', nested: true, required: true },
        { name: 'sidebarLabel', label: 'Sidebar label', type: 'text' },
        { name: 'sidebarOrder', label: 'Sidebar order', type: 'number' },
        { name: 'blocks', label: 'Content', type: 'blocks' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
    redirectsCollection(),
  ],
  blockTypes: [
    {
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
    },
  ],
  theme: { name: 'Acme Docs', variant: 'docs' },
})
```

## 2. Convert MDX and Load the Content

The skill ships three zero-dependency scripts:

- **`read-frontmatter.mjs`** parses YAML frontmatter (including nested `sidebar.label`/`sidebar.order`) and separates the body.
- **`mdx-to-markdown.mjs`** is a code-aware MDX converter. It drops `import`/`export` lines, turns `<Aside>` into GFM alerts (`> [!TIP]`), `<Card title>` into titled sections, and unwraps other JSX (`CardGrid`, `Tabs`, `Steps`), while leaving fenced code and inline code alone. `mdxToBlocks()` emits `richText`, `callout`, `code`, and `columns` blocks instead. It reports every component it flattened.
- **`migrate-starlight.mjs`** walks `src/content/docs`, writes one `page` per file and one `redirect` per published non-root page.

No Starlight server is needed:

```bash
node scripts/migrate-starlight.mjs ../astro-starlight-before --export cms-export.json
npx tanstack-cms import cms-export.json
```

`tanstack-cms import` writes the documents into the configured storage with a revision each and keeps them out of the client bundle; `--mode replace --yes` also removes pages deleted at the source. Imports skip hooks and validation, so run the parity test first.

The migrator also writes `src/seed-data.ts`; `defineCms({ seed: { documents: seedDocuments } })` loads it into an empty store (or on `tanstack-cms seed --force`). The worked example ships that way so it runs with no setup.

## 3. Verify

1. `pnpm --filter astro-starlight-after test:types` and `build`.
2. `pnpm --filter astro-starlight-after test:lib` runs `src/migration.test.ts`. It checks that every document passes `schemaFor(collection)`; that there are 6 pages (5 published; `guides/theming.md` is a draft) and 4 redirects, matching the 6 files in `astro-starlight-before/src/content/docs`; that frontmatter, sidebar fields, and bodies survived with the home page's Cards flattened; that `seedContent()` and `importContent()` load queryable documents; that `resolveRedirect('/start/installation/')` returns `/docs/start/installation` with status 301; and that each page's URL is its slug under `/docs`.
3. Live: `pnpm --filter astro-starlight-after dev`, then compare the sidebar with Starlight's, open `/docs/start/installation`, request `/start/installation/` (301), and check `/sitemap.xml`.

## Remaining Gaps

- **MDX components**: flattened to Markdown; restoring interactive behavior needs a block type and a renderer for it (see [Custom block renderers](../schema/blocks-and-rendering#custom-block-renderers)).
- **MDX expressions**: `{expressions}` and `export const` values aren't evaluated.
- **Hand-written sidebars**: groups come from slug segments, so external links, custom group labels, `sidebar.badge`, and `sidebar.hidden` need app work. Group labels are the title-cased first slug segment (`start` shows as "Start here"), not the `label` from `astro.config.mjs`.
- **Splash pages**: `template: splash`, `hero`, `banner`, `prev`/`next`, and `tableOfContents` aren't mapped; the home page becomes an ordinary page (a `hero` block can stand in).
- **i18n**: Starlight `locales` need migrating as documents with `locale` and `translationOf`.
- **Public search**: no Pagefind-style search page.
- **Auth**: decide who edits (`auth.getUser` and roles) before production.

## Next Steps

- [Migration overview](./overview)
- [Theming and variants](../schema/theming-and-variants)
- [Collections and fields](../schema/collections-and-fields)
- [Production deployment](../deployment/production)
