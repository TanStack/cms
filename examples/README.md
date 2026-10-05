# Examples

Each example app is a **thin consumer of `@tanstack-cms/core`**: it supplies its
own content model (collections + block palette) via `defineCms` in a
`cms.config.ts`, and gets the entire engine, admin UI, and route set from the
package. See [`blog`](./blog) for the canonical, working example.

## Migration pairs (planned)

The longer goal (see [`../CONCEPT.md`](../CONCEPT.md) §6) is to make the
migration story concrete: for each incumbent CMS, a **before** app (the original)
and an **after** app (the same site rebuilt as a thin TanStack CMS consumer), so
the conversion can be demonstrated and verified end to end.

| Pair | `-before` (source) | `-after` (TanStack CMS) | Status |
|---|---|---|---|
| `blog` | — | thin consumer of core | ✅ working |
| `payload-*` | a small Payload CMS app | migrated to `@tanstack-cms/core` | 📋 placeholder |
| `emdash-*` | a small EmDash (Astro) app | migrated to `@tanstack-cms/core` | 📋 placeholder |
| `wordpress-*` | a small WordPress site/export | migrated to `@tanstack-cms/core` | 📋 placeholder |

Each `*-after` app follows the `blog` shape: a `cms.config.ts` with the
collections mapped from the source CMS, and `routesDirectory` pointed at the core
package. The `*-before` apps hold the original source so the migration skill has a
real repo to convert and the diff is visible side by side.

These pairs are **not built yet** — the directories are placeholders describing
what goes in each. The scaffold, the extracted core, and the cross-package route
mechanism they all depend on are done.
