# wordpress-before

The **source** side of the WordPress → TanStack CMS migration example.

Unlike the other `*-before` apps, this isn't a running server — it's a single
**WXR export file**, [`export.wxr.xml`](./export.wxr.xml). WXR (WordPress
eXtended RSS) is the XML file WordPress produces at **wp-admin → Tools → Export →
"All content"**, and it's the canonical, portable input every WordPress migration
tool consumes. (WordPress itself needs PHP + MySQL to run; the export is the
format you actually migrate *from*.)

This is a small, representative hand-authored export — a backyard-garden blog,
"The Garden Path" — chosen to cover the surfaces a real migration must handle:

- **Gutenberg block markup** (`<!-- wp:paragraph -->` … comments wrapping HTML) —
  heading, list, quote, code, and image blocks.
- A **classic-editor** post (raw HTML, no block comments) — the migration handles
  both.
- A **draft** post (`<wp:status>draft</wp:status>` → `published:false`).
- **Featured images** wired the WordPress way: `<wp:postmeta>` `_thumbnail_id` →
  an `attachment` item's `<wp:attachment_url>`.
- **Authors** (`<dc:creator>` login resolved to the channel's display name),
  **categories**, and **tags**.

See [`../wordpress-after`](../wordpress-after) for the migrated result and
[`../wordpress-after/MIGRATION.md`](../wordpress-after/MIGRATION.md) for the
conversion map + gap report. The migration (and its reusable **HTML/Gutenberg →
Markdown** converter) lives in the
[`wordpress-to-tanstack-cms`](../../.claude/skills/wordpress-to-tanstack-cms/SKILL.md)
skill.
