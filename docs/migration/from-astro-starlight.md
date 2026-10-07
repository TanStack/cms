---
title: From Astro Starlight
id: from-astro-starlight
order: 3
description: "Migrate an Astro Starlight documentation site to @tanstack/cms-core by reading .md/.mdx files off disk, flattening MDX components, and enabling the docs layout variant."
keywords:
  - tanstack cms
  - astro starlight migration
  - mdx to markdown
  - docs cms
  - astro-starlight-to-tanstack-cms
---

This guide ports an **Astro Starlight** documentation site onto `@tanstack/cms-core`.

- **Claude Code skill**: [`.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/astro-starlight-before` (`:3012`) → `examples/astro-starlight-after` (`:3013`)

## Why Starlight Is the Inverse of Payload

Where the [Payload migration](./from-payload) reads a live REST API and converts Lexical JSON trees into Markdown, Starlight is the exact opposite:

- **Content is already Markdown on disk** (`src/content/docs/**/*.{md,mdx}`) — no running server and no database export needed.
- **Bodies carry over 1:1** into a `richText` block's `markdown` field.
- **The only conversion surface is MDX**: stripping top-level `import`/`export` statements and unwrapping JSX component tags (`<Card>`, `<CardGrid>`) without touching code fences.

## Quick Reference: Starlight → TanStack CMS

| Starlight Source | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `docs` content collection | `page` collection | Named `page` so `/p/$id`, `DocsLayout`, and `InteractivePageContent` work unchanged |
| `title` frontmatter | `title` (`'text'`) | `titleField: 'title'` |
| `description` frontmatter | `description` (`'textarea'`) | Compact 4-row editor |
| File path (`start/installation.md`) | `slug` (`'text'`) | Derived path (`/start/installation`; `index.mdx` → `/`) |
| `sidebar.label` frontmatter | `sidebarLabel` (`'text'`) | Used by `DocsLayout` left sidebar |
| `sidebar.order` frontmatter | `sidebarOrder` (`'number'`) | Used by `DocsLayout` to sort pages within a section |
| `draft: true` frontmatter | `published` (`'boolean'`) | Inverted: `published = draft !== true` |
| Markdown / MDX body | `blocks` (`'blocks'`) | Single `richText` block (`{ _type: 'richText', markdown }`) |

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
  ],
  seed: { documents: seedDocuments },
  theme: {
    name: 'Acme Docs',
    variant: 'docs',
  },
  auth: createMockAuth(),
})
```

## 2. Flatten MDX & Migrate Files Off Disk

The skill ships two zero-dependency scripts:

- **`scripts/read-frontmatter.mjs`** — Parses YAML frontmatter (`title`, `description`, nested `sidebar.label` / `sidebar.order`, `draft`) and separates the Markdown body.
- **`scripts/mdx-to-markdown.mjs`** — Code-fence-aware MDX flattener. Drops top-level `import`/`export` lines outside ```` ``` ```` code blocks, unwraps JSX component tags (`<Card title="Quick start">...</Card>` → inner text) while preserving `<Tag>` syntax inside inline code and fenced code blocks, and returns the list of flattened component names for your gap report.

Run the migrator against the Starlight repo directory (no server needed):

```bash
pnpm --filter astro-starlight-after migrate:data
# runs: node scripts/migrate-starlight.mjs ../astro-starlight-before
```

## 3. What Needs Human Judgment (Gap Report)

- **MDX components**: Components like `<Card>`, `<CardGrid>`, `<Tabs>`, or `<Steps>` are unwrapped to their inner Markdown text. To render them as structured components, add matching block types to `blockTypes` and `BlockView`.
- **Internal cross-page links**: Starlight links like `[Widgets](/guides/widgets/)` point to Starlight's URL structure; under `@tanstack/cms-core`, pages live at `/p/guides-widgets`.
- **Starlight-specific frontmatter**: `template: splash`, `hero` actions, `banner`, and multi-locale `locales` trees are not modeled in the default schema.

## Next Steps

- [Theming & Layout Variants](../schema/theming-and-variants) - Customize `DocsLayout` and `--cms-*` tokens
- [From EmDash](./from-emdash) - Migrate EmDash `seed.json` and Portable Text
- [From WordPress](./from-wordpress) - Migrate a WordPress WXR export
