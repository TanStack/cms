# docs-preview

Point it at any docs directory and preview that corpus in TanStack CMS — a
rendered docs site, faceted + full-text search, a read-only AI chat over the
docs, and an ingest health report. **The source tree is never written to.**

A dev tool for TanStack maintainers: a way to see a real docs corpus (TanStack
Router, DB, …) inside the CMS without a migration or a cutover.

## Run it

```sh
# one command: ingest (read-only) → load → serve on http://localhost:3017
pnpm --filter docs-preview preview ../path/to/library/docs

# or point at it with an env var
DOCS_DIR=../path/to/library/docs pnpm --filter docs-preview preview

# enable the AI chat by bringing a key (or set it later in /ai-settings)
ANTHROPIC_API_KEY=sk-ant-… pnpm --filter docs-preview preview ../path/to/docs
```

Each corpus gets its own data directory (keyed by the source path), so
previewing a second library never clobbers the first.

Example corpora in a sibling TanStack checkout:

```sh
pnpm --filter docs-preview preview ../../router/main/docs/router   # 162 pages
pnpm --filter docs-preview preview ../../db/main/docs              # larger
```

## What you get

- **`/docs`** — the corpus rendered with its **real sidebar** (sections and
  order come from `config.json`, not slug-segment guesses), cross-links
  rewritten so navigation works, and code blocks.
- **`/search`** — full-text search (the CMS's built-in FTS) with **facets**
  for section and framework.
- **`/ask`** — a **read-only, cited** chat over the docs. It can search and read
  pages but never writes; every answer links the pages it used. Needs a key.
- **`/report`** — the **ingest health report**: a summary plus a
  severity-filtered, per-file issue list (broken links / anchors, missing
  assets, unparseable frontmatter, unknown MDX, nav-placement notes).
- **`/content`** — the canned CMS admin, to browse the ingested records.

## Preview-mode contract

1. **Read-only source.** The docs directory is only ever read. The ingest
   records a checksum of the tree; `tests/read-only.test.ts` proves the tree is
   byte-identical before and after a run.
2. **Everything goes through the door.** Ingested pages are loaded with
   `importContent`, which routes every document through the collection's
   document-state strategy — attributed to the `import` actor, audited, with a
   revision each. Nothing writes raw tables.

## Nav precedence

A TanStack docs tree expresses navigation three ways at once. The ingest
resolves them in this order and **reports conflicts** in `/report`:

1. **`config.json`** — the docs config's `sections` / `children` (source of truth)
2. **frontmatter** — a page's `order` / `sidebar.order` when it isn't in config
3. **directory structure** — the file tree, as a last resort

MDX components (rare in TanStack docs, which are `.md`) are passed through and
flagged in the report, not mapped to blocks.

## Configuration

| Env var                   | Default             | Purpose                                                |
| ------------------------- | ------------------- | ------------------------------------------------------ |
| `DOCS_DIR`                | —                   | The docs directory to ingest (or pass as the CLI arg). |
| `ANTHROPIC_API_KEY`       | —                   | Enables `/ask`. Else set a key at `/ai-settings`.      |
| `DOCS_PREVIEW_MODEL`      | `claude-sonnet-4-6` | The Claude model for `/ask`.                           |
| `DOCS_PREVIEW_TITLE`      | source dir name     | The site title.                                        |
| `DOCS_PREVIEW_DATA_DIR`   | `.data-<corpus>`    | Where the PGlite store lives.                          |
| `DOCS_PREVIEW_INGEST_DIR` | `.ingest-<corpus>`  | Where ingest artifacts live.                           |

**BYOK.** The AI chat takes a key from `ANTHROPIC_API_KEY` _or_ one pasted at
`/ai-settings` (stored in the data dir, local use only). With no key, `/ask` is
disabled and says so — search and preview still work.

## How it works

```
scripts/ingest-docs.mjs   walk the tree (read-only) → cms-export.json,
                          nav.json, ingest-report.json
scripts/load-export.mjs   importContent(cms-export.json) → PGlite, via jiti
scripts/preview.mjs       ingest → load → serve (the `preview` script)
```

The content model is one `page` collection (`src/cms.definition.ts`); the AI
adapter, theme, and local identity are in `src/cms.config.ts`.

## Scope

This is an acceptance/preview tool, not a starter and not a production port. It
does **not** edit the docs, sync back to the filesystem, or publish anywhere —
it ingests, renders, searches, and answers questions about a corpus, read-only.
