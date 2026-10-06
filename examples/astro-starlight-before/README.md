# astro-starlight-before (placeholder)

The **source** side of the Astro [Starlight](https://starlight.astro.build) →
TanStack CMS migration example.

Goes here: a small Starlight docs site — an Astro project with a `docs` content
collection (`src/content.config.ts` using `docsLoader()` + `docsSchema()`) and a
handful of Markdown/MDX pages under `src/content/docs/` with frontmatter
(`title`, `description`, `sidebar`, etc.).

This is the real repo the migration reads from. Unlike Payload (Lexical → the
hard case), Starlight bodies are **already Markdown**, so the content maps almost
directly onto the core's markdown `richText` block — the migration's job is
mostly frontmatter → collection fields and the sidebar/nav structure. MDX
components are the gap surface (the core renders Markdown, not MDX).

> Not built yet.
