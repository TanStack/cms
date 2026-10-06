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
| `payload-*` | Payload v3 + SQLite (`:3010`) | migrated to `@tanstack-cms/core` (`:3011`) | ✅ built — see [payload-after/MIGRATION.md](./payload-after/MIGRATION.md) |
| `astro-starlight-*` | a small Astro Starlight docs site (`:3012`) | migrated to `@tanstack-cms/core` (`:3013`) | ✅ built — see [astro-starlight-after/MIGRATION.md](./astro-starlight-after/MIGRATION.md) |
| `emdash-*` | a small EmDash (Astro) app | migrated to `@tanstack-cms/core` | 📋 placeholder |
| `wordpress-*` | a small WordPress site/export | migrated to `@tanstack-cms/core` | 📋 placeholder |

Two pairs are built, each with its own Claude Code migration skill:

- **Payload** (`payload-before` → `payload-after`) — the hard case. `payload-before`
  is a real, runnable Payload v3 + SQLite CMS; the port converts **Lexical**
  editor-state to Markdown over the live REST API. Skill:
  [`.claude/skills/payload-to-tanstack-cms`](../.claude/skills/payload-to-tanstack-cms/SKILL.md).
- **Astro Starlight** (`astro-starlight-before` → `astro-starlight-after`) — the
  easy inverse. `astro-starlight-before` is a real Starlight docs site; because its
  bodies are already Markdown **files on disk**, the migrator needs no server and no
  rich-text conversion — the gap is MDX components + the sidebar/nav tree. Skill:
  [`.claude/skills/astro-starlight-to-tanstack-cms`](../.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md).

Each `*-after` app follows the `blog` shape: a `cms.config.ts` with the
collections mapped from the source CMS, and `routesDirectory` pointed at the core
package. The `*-before` apps hold the original source so the migration skill has a
real repo to convert and the diff is visible side by side. Each `*-after` carries a
`MIGRATION.md` with its conversion map and gap report.

The `emdash-*` and `wordpress-*` pairs are **not built yet** — those directories
are placeholders describing what goes in each.
