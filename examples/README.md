# Examples

Each example app is a **thin consumer of `@tanstack/cms-core`**: it supplies its
own content model (collections + block palette) via `defineCms` in a
`cms.config.ts`, and gets the entire engine, admin UI, and route set from the
package. See [`blog`](./blog) for the canonical, working example.

## Migration pairs (planned)

The longer goal (see [`../CONCEPT.md`](../CONCEPT.md) §6) is to make the
migration story concrete: for each incumbent CMS, a **before** app (the original)
and an **after** app (the same site rebuilt as a thin TanStack CMS consumer), so
the conversion can be demonstrated and verified end to end.

| Pair                | `-before` (source)                            | `-after` (TanStack CMS)                    | Status                                                                                    |
| ------------------- | --------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `blog`              | —                                             | thin consumer of core                      | ✅ working                                                                                |
| `payload-*`         | Payload v3 + SQLite (`:3010`)                 | migrated to `@tanstack/cms-core` (`:3011`) | ✅ built — see [payload-after/MIGRATION.md](./payload-after/MIGRATION.md)                 |
| `astro-starlight-*` | a small Astro Starlight docs site (`:3012`)   | migrated to `@tanstack/cms-core` (`:3013`) | ✅ built — see [astro-starlight-after/MIGRATION.md](./astro-starlight-after/MIGRATION.md) |
| `emdash-*`          | a real EmDash blog — Astro + SQLite (`:3014`) | migrated to `@tanstack/cms-core` (`:3015`) | ✅ built — see [emdash-after/MIGRATION.md](./emdash-after/MIGRATION.md)                   |
| `wordpress-*`       | a WordPress WXR export (`export.wxr.xml`)     | migrated to `@tanstack/cms-core` (`:3016`) | ✅ built — see [wordpress-after/MIGRATION.md](./wordpress-after/MIGRATION.md)             |

All four migration pairs are built, each with its own Claude Code migration skill.
They span the spectrum of source formats — from rich-text trees that need a
converter to Markdown-on-disk that doesn't:

- **Payload** (`payload-before` → `payload-after`) — the hard case. `payload-before`
  is a real, runnable Payload v3 + SQLite CMS; the port converts **Lexical**
  editor-state to Markdown over the live REST API. Skill:
  [`.claude/skills/payload-to-tanstack-cms`](../.claude/skills/payload-to-tanstack-cms/SKILL.md).
- **Astro Starlight** (`astro-starlight-before` → `astro-starlight-after`) — the
  easy inverse. `astro-starlight-before` is a real Starlight docs site; because its
  bodies are already Markdown **files on disk**, the migrator needs no server and no
  rich-text conversion — the gap is MDX components + the sidebar/nav tree. Skill:
  [`.claude/skills/astro-starlight-to-tanstack-cms`](../.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md).
- **EmDash** (`emdash-before` → `emdash-after`) — both at once. `emdash-before` is a
  real EmDash blog (Cloudflare's Astro-native CMS) scaffolded by `npm create emdash`;
  rich text is **Portable Text** (structured JSON, like Payload's Lexical → needs a
  converter), but the source is read **off disk** from EmDash's `seed/seed.json`
  (its REST API needs auth, like Starlight's file-based read). Skill:
  [`.claude/skills/emdash-to-tanstack-cms`](../.claude/skills/emdash-to-tanstack-cms/SKILL.md).
- **WordPress** (`wordpress-before` → `wordpress-after`) — the classic. The source
  is a **WXR export** file (read off disk) whose bodies are **HTML / Gutenberg block
  markup**, so the hard surface is an HTML → Markdown converter that handles both
  Gutenberg and classic-editor content, and resolves featured images via
  `_thumbnail_id`. Skill:
  [`.claude/skills/wordpress-to-tanstack-cms`](../.claude/skills/wordpress-to-tanstack-cms/SKILL.md).

Each `*-after` app follows the `blog` shape: a `cms.config.ts` with the
collections mapped from the source CMS, and `routesDirectory` pointed at the core
package. The `*-before` apps hold the original source so the migration skill has a
real repo to convert and the diff is visible side by side. Each `*-after` carries a
`MIGRATION.md` with its conversion map and gap report. (`emdash-before` is a
standalone npm project outside the pnpm workspace, and `wordpress-before` is a WXR
export file rather than a runnable app — see their READMEs.)

The `wordpress-*` pair is **not built yet** — that directory is a placeholder
describing what goes in it.
