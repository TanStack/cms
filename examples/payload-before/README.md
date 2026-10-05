# payload-before (placeholder)

The **source** side of the Payload → TanStack CMS migration example.

Goes here: a small, self-contained [Payload CMS](https://payloadcms.com) app — a
couple of collections (e.g. `pages`, `posts`) defined as Payload TypeScript config,
with a few seeded documents and (ideally) a Lexical rich-text field, since
Lexical → blocks is the known-hard conversion surface.

This app is the real repo the migration skill reads from. Its collections, fields,
hooks, and access-control functions are what get mapped to the `-after` app's
`cms.config.ts` + core server functions (see [`../../CONCEPT.md`](../../CONCEPT.md) §6).

> Not built yet.
