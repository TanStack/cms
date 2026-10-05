# payload-before

The **source** side of the Payload → TanStack CMS migration example: a small,
runnable [Payload v3](https://payloadcms.com) CMS on SQLite (libsql). This is the
real repo the migration reads from — its collections, fields, blocks, and uploads
are what get mapped to the `-after` app.

## Content model

| Collection | Shape | Migration target |
|---|---|---|
| `pages` | `title`, `slug`, `hero` (upload), `layout` (blocks: hero / richText / image / cta), `published` | TanStack CMS `page` collection + block palette |
| `posts` | `title`, `author`, `excerpt`, `body` (Lexical rich text), `published` | TanStack CMS `post` collection |
| `media` | upload + `alt` | core image fields + media pipeline |
| `users` | auth | out of scope in the POC (gap report) |

The `richText` block's Lexical `content` and the post `body` are the **hard
migration surface** (Lexical → the core's markdown block), on purpose.

## Run

```bash
cp .env.example .env
pnpm install                 # from the repo root (workspace) or here
pnpm generate:importmap
pnpm generate:types
pnpm seed                    # creates admin@example.com / admin + seed content
pnpm dev                     # http://localhost:3010/admin
```

SQLite file: `payload.db` (git-ignored). Uploaded media: `media/` (git-ignored).
