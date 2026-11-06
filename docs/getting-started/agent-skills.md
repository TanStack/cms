---
title: Agent Skills (Migrations)
id: agent-skills
order: 4
description: "Use the built-in Claude Code skills to migrate Payload CMS, Astro Starlight, EmDash, and WordPress projects to TanStack CMS."
keywords:
  - tanstack cms
  - agent skills
  - claude code skills
  - payload migration
  - astro starlight migration
  - emdash migration
  - wordpress migration
---

TanStack CMS ships built-in Claude Code skills under `.claude/skills/`: a starter-selection skill that picks the right starter from [`starters/catalog.json`](https://github.com/TanStack/cms/blob/main/starters/catalog.json) before you build, and four migration skills that port existing CMS projects into TanStack Start apps built on `@tanstack/cms-core` and `@tanstack/cms-ui-react`.

## Starter Selection Skill (`select-cms-starter`)

Before starting a new TanStack CMS project or feature, run the `select-cms-starter` skill (`.claude/skills/select-cms-starter/SKILL.md`). It walks the Q1–Q13 decision flowchart in [Choosing a Starter](./choosing-a-starter) against `starters/catalog.json`, disambiguates nearest-neighbour classes, enforces the banner-app exclusion (`contact-cards` instead of `prm`, `runtime-tables` instead of `data`), and checks `requires` and `status` before any code is written.

Why skills instead of a one-click importer? Because the long tail of a real CMS migration is custom schema code, rich-text ASTs, and site conventions — the exact surface a static CLI importer chokes on, and the exact surface a coding agent with a structured skill and a deterministic converter script handles cleanly.

## Available Migration Skills

| Skill | Source Format | Rich-Text Converter | Worked Example |
|---|---|---|---|
| `payload-to-tanstack-cms` | Live Payload v3 REST API + `payload.config.ts` | Lexical JSON → Markdown (`lexical-to-markdown.mjs`) | `examples/payload-before` → `examples/payload-after` |
| `astro-starlight-to-tanstack-cms` | `.md` / `.mdx` files on disk (`src/content/docs/`) | MDX → Markdown flattener (`mdx-to-markdown.mjs`) | `examples/astro-starlight-before` → `examples/astro-starlight-after` |
| `emdash-to-tanstack-cms` | `seed/seed.json` on disk | Portable Text → Markdown (`portable-text-to-markdown.mjs`) | `examples/emdash-before` → `examples/emdash-after` |
| `wordpress-to-tanstack-cms` | WordPress WXR XML export (`export.wxr.xml`) | Gutenberg / HTML → Markdown (`html-to-markdown.mjs`) | `examples/wordpress-before` → `examples/wordpress-after` |

## What Every Skill Does

Each skill follows the same seven-step workflow:

1. **Prerequisites** - Locate the source repo, seed file, or export and the target workspace directory.
2. **Discover the source** - Inventory collections, post types, fields, blocks, rich-text formats, media references, and features that need a decision (auth, taxonomies, custom hooks).
3. **Scaffold the target app** - Create a TanStack Start app that depends on `@tanstack/cms-core` and `@tanstack/cms-ui-react`, with a `vite.config.ts` that mounts `createRoutes(definition)` from `@tanstack/cms-ui-react/virtual-routes`, a `tsconfig.json`, and a `src/router.tsx` that imports `./cms.config`.
4. **Map the schema (`src/cms.config.ts`)** - Translate source collections and fields into `defineCms({ collections, blockTypes, seed, theme })`.
5. **Migrate the data (`src/seed-data.ts`)** - Run the skill's converter script to transform source content and rich-text trees into `seedDocuments`, which the config passes as `seed: { documents: seedDocuments }`.
6. **Verify parity** - Run `tsc --noEmit`, boot the dev server, query `POST /api/cms/v1/ops/listDocumentSummaries` with `{"collection":"post","status":"all"}`, compare document counts and `published` flags against the source, and spot-check rendered pages at `/p/$id` and `/post/$id`.
7. **Write `MIGRATION.md`** - Emit the exact conversion tables used and an honest **gap report** listing everything that needs human judgment (media byte re-homing, dropped taxonomies, custom MDX/Lexical/Portable Text nodes, or custom hooks).

## Running a Skill

Open the repository in Claude Code (or any agent harness that loads `.claude/skills/*/SKILL.md`) and prompt:

```text
Migrate examples/payload-before to TanStack CMS at examples/payload-after using the payload-to-tanstack-cms skill.
```

You can also run each skill's converter self-tests directly from the terminal:

```bash
node .claude/skills/payload-to-tanstack-cms/scripts/lexical-to-markdown.mjs
node .claude/skills/astro-starlight-to-tanstack-cms/scripts/mdx-to-markdown.mjs
node .claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs
node .claude/skills/wordpress-to-tanstack-cms/scripts/html-to-markdown.mjs
```

## After the Migration

Migrated content lives in `defineCms({ seed })`, which is written the first time the store is empty. To load it into a database that already has content, or to move content between environments, use the CLI:

```bash
npx tanstack-cms seed --force          # re-apply the seed documents
npx tanstack-cms export --out content.json
npx tanstack-cms import content.json --mode skip-existing
```

Before going live, add the `tanstackCms()` Vite plugin from `@tanstack/cms-ui-react/vite` if the scaffolded app installs the published packages, configure real `auth`, and follow the [Production Deployment](../deployment/production.md) guide.

## Next Steps

- [Migration Overview](../migration/overview) - Compare the four migration paths side by side
- [From Payload CMS](../migration/from-payload) - Detailed Payload v3 conversion guide
- [From Astro Starlight](../migration/from-astro-starlight) - Detailed Starlight conversion guide
- [From EmDash](../migration/from-emdash) - Detailed EmDash conversion guide
- [From WordPress](../migration/from-wordpress) - Detailed WordPress WXR conversion guide
- [From Sanity](../migration/from-sanity) - Detailed Sanity Portable Text & dataset conversion guide
