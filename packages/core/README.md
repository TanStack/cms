# @tanstack/cms-core

The framework-agnostic engine behind TanStack CMS: schema-as-code, the content
store and review queue, revisions, scheduling, i18n, media, auth guards, and
the agent operation registry.

```bash
pnpm add @tanstack/cms-core
```

Most apps also install [`@tanstack/cms-ui-react`](../ui-react) (admin + public
routes) and [`@tanstack/cms-api`](../api) (server functions, HTTP, MCP).

## Define your content model

```ts
// src/cms.config.ts
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      imageField: 'cover',
      bodyField: 'body',
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'text' },
        { name: 'cover', label: 'Cover', type: 'image' },
        { name: 'body', label: 'Body', type: 'markdown' },
      ],
    },
  ],
  blockTypes: [],
})
```

`defineCms` is isomorphic: import the config from your router entry so the
model is registered on both client and server.

## Entry points

| Import                                   | Runs on         | Contents                                                                                                                             |
| ---------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `@tanstack/cms-core`                     | client + server | `defineCms`, schema helpers, `opSchemas`, auth types, theme                                                                          |
| `@tanstack/cms-core/server`              | server          | store (`readDocument`, `commitDocument`, `stageWrite`, `approve`, …), media library, `runOp`, auth guards, `CmsError`                |
| `@tanstack/cms-core/storage`             | config          | `StorageAdapter` contract, `createSqliteStorage()`, `createD1Storage()`, `createMarkdownStorage()`, `createSqlStorage()`, migrations |
| `@tanstack/cms-core/storage/conformance` | tests           | `runStorageConformance()` for custom storage adapters                                                                                |
| `@tanstack/cms-core/media`               | config          | `MediaAdapter` contract, `createLocalMedia()`, image sniffing                                                                        |
| `@tanstack/cms-core/media/conformance`   | tests           | `runMediaConformance()` for custom media adapters                                                                                    |

## Storage

By default content lives in SQLite at `<dataDir>/cms.db` (Node's built-in
`node:sqlite`, WAL mode, no native addon), with schema migrations tracked in
the database. Swap backends globally with `defineCms({ storage })` or per
collection with `defineCollection({ storage })`:

```ts
import { createD1Storage, createMarkdownStorage, createSqliteStorage } from '@tanstack/cms-core/storage'
import { libsqlStorage } from '@tanstack/cms-store-libsql'

defineCms({ /* … */, storage: createSqliteStorage({ path: '/var/lib/cms/cms.db' }) })
defineCms({ /* … */, storage: createD1Storage({ binding: () => env.DB }) })
defineCms({ /* … */, storage: createMarkdownStorage({ dir: 'content/posts' }) })
defineCms({ /* … */, storage: libsqlStorage({ url: process.env.TURSO_DATABASE_URL!, authToken: process.env.TURSO_AUTH_TOKEN }) })
```

Adapters only persist records. Validation, hooks, revisions, the review
queue, and scheduling all live in core, so every backend behaves the same.
That guarantee is checked by `runStorageConformance()`.

## Media

Uploads are sniffed from their bytes, size-limited (`uploads.maxBytes`,
default 10 MiB), and SVGs are sanitized. Metadata (filename, dimensions, alt)
is stored in the database, and bytes go to the media adapter, which defaults
to `<dataDir>/uploads`:

```ts
import { s3Media } from '@tanstack/cms-media-s3'
defineCms({ /* … */, media: s3Media({ bucket: 'cms', endpoint: process.env.R2_ENDPOINT }) })
```

Documents store `/api/media/<id>`, so switching adapters never rewrites
content. With the optional `sharp` package installed, `/api/media/<id>?w=640&format=webp`
resizes and re-encodes images on the fly.

## License

MIT
