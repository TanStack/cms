# astro-starlight-after (placeholder)

The **result** side of the Astro [Starlight](https://starlight.astro.build) →
TanStack CMS migration example.

Goes here: a thin `@tanstack-cms/core` consumer (same shape as [`../blog`](../blog))
whose `cms.config.ts` is the migrated equivalent of
[`../astro-starlight-before`](../astro-starlight-before) — a `doc` collection whose
fields come from the Starlight frontmatter schema, with each Markdown/MDX file's
body carried over as a markdown `richText` block (no Lexical conversion needed).

Pair it against `astro-starlight-before` to show the before/after diff. The gap
report covers MDX components, the sidebar/navigation tree, and cross-page links.

> Not built yet.
