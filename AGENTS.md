# AGENTS — TanStack CMS monorepo

## Status: pre-publication — restructure freely

This library is **pre-publication**. None of the `@tanstack/cms-*` / `@tanstack/search-*`
packages are on npm, and **nothing outside this repo depends on them**. That means:

- **Break public APIs at will.** Rename, move, split, merge, or delete modules,
  exports, entry points, and types whenever it makes the design better. No
  backward-compatibility burden, no deprecation cycles, no changesets required
  for consumer-facing breaks.
- **Reshape package boundaries freely** — new entry points (e.g. a tree-shakeable
  `/read` surface), new packages, re-layering of `core` internals, etc.
- The only bar is **internal consistency**: the monorepo must still build and its
  tests must pass after a change. Update all in-repo call sites (apps, examples,
  starters) as part of the same change.

Don't preserve an awkward API out of compat fear — spindle, fold, and mutilate
as needed, then make the whole repo green.

## Architectural direction (edge-first reads)

Deploying to edge runtimes (e.g. Kody/workerd) proved that the **read/render
path must be tree-shakeable to a tiny bundle with no server engine** — no
`@tanstack/cms-core/server` barrel, no embedded PGlite (WASM/eval), no AI /
code-mode / MCP, no `node:*`. See issues #63 (edge-read refactor) and #64 (Kody
platform ask for the write/admin engine). Target split:

- **read path** (public pages): pure query + renderers, edge-deployable.
- **write / admin / migrate path**: the heavy engine, runs on a warm/Node-ish
  runtime, never in the hot read worker.
