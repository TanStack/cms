---
title: From Astro Starlight
id: from-astro-starlight
order: 3
description: "Migrate an Astro Starlight documentation site to @tanstack/cms-core: compare architectural approaches, pros and cons, supported vs. unsupported features, and convert .md/.mdx files and frontmatter."
keywords:
  - tanstack cms
  - astro starlight migration
  - mdx to markdown
  - docs cms
  - astro-starlight-to-tanstack-cms
  - starlight vs tanstack cms
---

This guide ports an **Astro Starlight** documentation site onto `@tanstack/cms-core`.

- **Claude Code skill**: [`.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/astro-starlight-before` (`:3012`) → `examples/astro-starlight-after` (`:3013`)

## Architectural Differences: Astro Starlight vs. TanStack CMS

Where the [Payload migration](./from-payload) reads a live REST API and converts Lexical JSON trees into Markdown, Starlight is the exact opposite: content is already Markdown on disk (`src/content/docs/**/*.{md,mdx}`). However, moving from a static file-based documentation generator to a live, agent-native CMS introduces important architectural shifts:

| Architectural Layer | Astro Starlight | TanStack CMS (`@tanstack/cms-core`) |
|---|---|---|
| **Runtime Model** | **Build-time static site generator (SSG)** on Astro; every content edit requires a git commit and full rebuild | **Live full-stack application** on TanStack Start + TanStack Router; edits publish immediately (or via `/review`) without rebuilding the app |
| **Content Storage** | `.md` / `.mdx` files in `src/content/docs/` indexed at build time into `.astro/data-store.json` | **`node:sqlite` (`DatabaseSync` WAL)** at `<dataDir>/cms.db` seeded on first boot from `src/seed-data.ts` |
| **Schema Definition** | Astro Content Collections (`src/content.config.ts`) with `docsSchema()` validating YAML frontmatter | `defineCms({ collections, blockTypes })` with `theme: { variant: 'docs' }` driving Zod schemas, `DocsLayout` sidebar navigation, inline forms, and MCP tools |
| **Rich-Text & Components** | Markdown + **MDX** (compile-time JSX imports like `<Card>`, `<CardGrid>`, `<Aside>`, `<Tabs>`) | **GitHub-Flavored Markdown** (with GFM tables and callout alerts) + runtime typed `blocks` (`richText`, `callout`, `code`, `columns`, `image`, `cta`) |
| **Navigation & Layout** | File-tree or `astro.config.mjs` `sidebar` config compiled into Starlight's Astro layout | Built-in **`DocsLayout`** (`theme.variant: 'docs'`) that groups published `page` documents by URL path prefix and orders them by `sidebarOrder` and `sidebarLabel` |
| **Authoring UX** | Code editor + git PR workflow only (no browser editor) | **Browser admin (`/edit/page/$id`) + On-Page Visual/AI Editor** (`Ctrl`/`⌥`+click any section on `/p/$id`) + conversational `/agent` |
| **AI & Agent Governance** | External repo agents opening git PRs | Built-in **HTTP MCP (`/api/mcp`)**, **in-page WebMCP (`WebMcpBadge`)**, and **`/review` approval queue** with numbered SQLite revisions |

## Pros & Cons of Migrating from Astro Starlight

### Pros

- **Live browser & on-page editing for non-engineering contributors**: Technical writers, PMs, and support engineers can hold `Ctrl`/`⌥` and click any paragraph or callout directly on `/p/$id` to edit inline or ask AI to update docs without cloning a git repo or waiting for CI builds.
- **Agent-native documentation maintenance**: External MCP clients (`/api/mcp`), browser agents (`WebMcpBadge`), and the built-in `/agent` can audit and update stale documentation, with every proposed change staged safely in `/review` with a side-by-side diff.
- **No rich-text impedance mismatch**: Because Starlight content is already Markdown, prose bodies, code blocks, and GFM tables carry over 1:1 without lossy AST conversion.
- **Built-in revision history & scheduled docs**: Every doc update records an immutable numbered revision in SQLite (`list_revisions`, `restore_revision`) and supports scheduled release dates (`publishAt` / `schedule_document`) for product launches.

### Cons & Tradeoffs

- **Compile-time MDX JSX components vs. runtime CMS blocks**: Starlight allows arbitrary Astro/React JSX components and JavaScript expressions inside `.mdx` files. Because `@tanstack/cms-core` stores content as safe data in SQLite rather than executable code, MDX components are converted into GFM alerts/headings or typed `blocks` (`callout`, `code`, `columns`), or unwrapped to their inner Markdown.
- **Static CDN hosting vs. Node/SQLite server**: A static Starlight build can be dropped onto any static file bucket. TanStack CMS runs a TanStack Start server backed by `node:sqlite` (`<dataDir>/cms.db`) to power live editing, MCP tools, and the review queue.
- **Built-in Pagefind static search**: Starlight bundles Pagefind for build-time static search indexing; in TanStack CMS, search and querying run through `list_documents` / Algolia DocSearch or custom server routes.

## What Is Supported vs. What Is Not Supported

### Supported (Automatic via Skill & Converter)

- **Filesystem Discovery (`src/content/docs/**/*.{md,mdx}`)**: Reads nested directories off disk without booting an Astro server and derives deterministic document IDs (`index.mdx` → `home`, `start/installation.md` → `start-installation`).
- **YAML Frontmatter (`scripts/read-frontmatter.mjs`)**:
  - `title` → `title` (`'text'`)
  - `description` → `description` (`'textarea'`)
  - `sidebar.label` → `sidebarLabel` (`'text'`)
  - `sidebar.order` → `sidebarOrder` (`'number'`)
  - `draft` → `published` (`'boolean'`, inverted: `published = draft !== true`)
  - `publishAt` / `date` → `'date'` or `'datetime'`
- **Code-Fence-Aware MDX Conversion (`scripts/mdx-to-markdown.mjs`)**:
  - Preserves fenced code blocks (```` ```ts ````) and inline code spans (`` `<Card>` ``) verbatim so code examples in documentation are never altered.
  - Strips top-level `import` and `export` statements outside code fences.
  - Converts `<Aside type="tip|note|caution|danger" title="...">` and `<Callout>` into **GitHub-Flavored Markdown alerts** (`> [!TIP]`, `> [!CAUTION]`) *and* typed `callout` CMS blocks via `mdxToBlocks()`.
  - Converts `<Card title="...">` into titled `###` Markdown sections and `<TabItem label="...">` into `####` subsections.
  - Returns the sorted list of all encountered JSX component names (`components`) so `MIGRATION.md` can report every transformed tag.
- **`DocsLayout` Left Sidebar Navigation**: Setting `theme: { variant: 'docs' }` in `src/cms.config.ts` automatically renders a grouped documentation sidebar ordered by `sidebarOrder` and labeled by `sidebarLabel` (or `title`).

### Partially Supported (Requires Configuration or Manual Adaptation)

- **Internal Cross-Page Links**: Starlight links like `[Widgets](/guides/widgets/)` use trailing-slash directory paths; under `@tanstack/cms-core`, documentation pages render at `/p/guides-widgets`. You can rewrite internal links in `migrate-starlight.mjs` or add route redirects.
- **Custom Interactive MDX Components**: Standard Starlight components (`<Aside>`, `<Card>`, `<CardGrid>`, `<Tabs>`, `<TabItem>`, `<Steps>`) convert cleanly into GFM and core blocks. If your docs use custom interactive JSX widgets, register a matching block type in `blockTypes` and render it in `BlockView`.

### Not Supported (Flagged in `MIGRATION.md` Gap Report)

- **Executable JavaScript Expressions in MDX (`{variable}`, inline `export const`)**: Dynamic JS expressions outside JSX tags are not evaluated at runtime by `react-markdown`.
- **Starlight Landing-Page Frontmatter (`template: splash`, `hero.actions`, `banner`)**: Splash-page-specific frontmatter keys are not modeled by default; map landing pages to a `hero` + `cta` block in the `page` collection if desired.
- **Starlight `astro.config.mjs` Manual Sidebar Arrays & Autogenerate Rules**: `DocsLayout` derives navigation directly from published `page` documents' `slug`, `sidebarLabel`, and `sidebarOrder` fields rather than parsing `astro.config.mjs`.

## Quick Reference: Starlight → TanStack CMS Mapping

| Starlight Source | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `docs` content collection | `page` collection | Named `page` so `/p/$id`, `DocsLayout`, and `InteractivePageContent` work unchanged |
| `title` frontmatter | `title` (`'text'`) | `titleField: 'title'` |
| `description` frontmatter | `description` (`'textarea'`) | Compact 4-row editor |
| File path (`start/installation.md`) | `slug` (`'text'`) | Derived path (`/start/installation`; `index.mdx` → `/`) |
| `sidebar.label` frontmatter | `sidebarLabel` (`'text'`) | Used by `DocsLayout` left sidebar |
| `sidebar.order` frontmatter | `sidebarOrder` (`'number'`) | Used by `DocsLayout` to sort pages within a section |
| `draft: true` frontmatter | `published` (`'boolean'`) | Inverted: `published = draft !== true` |
| Markdown / MDX body | `blocks` (`'blocks'`) | `richText` + extracted `callout` blocks via `mdxToMarkdown` / `mdxToBlocks` |

Document IDs derive deterministically from the file path: root `index.{md,mdx}` becomes `home` (`slug: '/'`); nested `start/installation.md` becomes `start-installation` (`slug: '/start/installation'`).

## 1. Configure `page` and the `'docs'` Theme Variant

In `src/cms.config.ts`, set `theme.variant: 'docs'` so `@tanstack/cms-core` renders `DocsLayout` with the grouped left sidebar navigation tree on `/` and `/p/$id`:

```typescript
import { createMockAuth, defineCms } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

export const cms = defineCms({
  collections: {
    page: {
      name: 'page',
      label: 'Docs pages',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'description', label: 'Description', type: 'textarea' },
        { name: 'slug', label: 'Slug', type: 'text' },
        { name: 'sidebarLabel', label: 'Sidebar label', type: 'text' },
        { name: 'sidebarOrder', label: 'Sidebar order', type: 'number' },
        { name: 'blocks', label: 'Content', type: 'blocks' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    },
  },
  blockTypes: [
    {
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
    },
    {
      type: 'callout',
      label: 'Callout',
      fields: [
        {
          name: 'tone',
          label: 'Tone',
          type: 'select',
          options: ['note', 'tip', 'important', 'warning', 'caution'],
        },
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'markdown', label: 'Body (markdown)', type: 'textarea' },
      ],
    },
  ],
  seed: { documents: seedDocuments },
  theme: {
    name: 'Acme Docs',
    variant: 'docs',
  },
  auth: createMockAuth(),
})
```

## 2. Convert MDX & Migrate Files Off Disk

The skill ships two zero-dependency scripts:

- **`scripts/read-frontmatter.mjs`** — Parses YAML frontmatter (`title`, `description`, nested `sidebar.label` / `sidebar.order`, `draft`) and separates the Markdown body.
- **`scripts/mdx-to-markdown.mjs`** — Code-fence-aware MDX converter (`mdxToMarkdown` and `mdxToBlocks`). Drops top-level `import`/`export` lines outside ```` ``` ```` code blocks, converts `<Aside>` / `<Callout>` into GFM alerts and `callout` blocks, formats `<Card title="...">` and `<TabItem label="...">` into Markdown headings, unwraps remaining JSX wrapper tags while preserving `<Tag>` syntax inside inline code and fenced code blocks, and returns the list of flattened component names for your gap report.

Run the migrator against the Starlight repo directory (no server needed):

```bash
pnpm --filter astro-starlight-after migrate:data
# runs: node scripts/migrate-starlight.mjs ../astro-starlight-before
```

## Next Steps

- [Theming & Layout Variants](../schema/theming-and-variants) - Customize `DocsLayout` and `--cms-*` tokens
- [From EmDash](./from-emdash) - Migrate EmDash `seed.json` and Portable Text
- [From WordPress](./from-wordpress) - Migrate a WordPress WXR export
- [From Sanity](./from-sanity) - Migrate Sanity Portable Text and datasets
