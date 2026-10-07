# @tanstack/cms-core

The agent-native CMS engine for TanStack Start: schema-as-code, a human-approval
review queue, MCP/WebMCP surfaces, the admin + public UI, and the route set — all
in one package. An app consumes it by supplying only its content model via
`defineCms`. See the repo [README](../../README.md) and the working
[`examples/blog`](../../examples/blog) consumer.

## Entry points

| Import                          | Contents                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@tanstack/cms-core`            | Client-safe: `defineCms`, `getCmsConfig`, the schema/field system + derived Zod helpers, `opSchemas`, and UI (`BlockView`, `MediaImg`, `WebMcpBadge`). |
| `@tanstack/cms-core/server`     | Server-only: the JSON store + review queue, `runOp`, `cmsTools`, `cmsMcp`, the TanStack Start server functions, and the media/image handlers.          |
| `@tanstack/cms-core/styles.css` | The stylesheet (Tailwind entry + rich-text typography).                                                                                                |
| `.../src/routes`                | The CMS route files — mounted by pointing an app's router generator `routesDirectory` here (see the repo README).                                      |

## The config seam

Every module reads the content model lazily through `getCmsConfig()`, so nothing
is hard-coded. The consuming app calls `defineCms` once at startup:

```ts
import { defineCms } from '@tanstack/cms-core'

defineCms({
  collections, // Record<string, Collection>
  blockTypes, // Array<BlockType> — the block palette
  dataDir, // optional; defaults to <cwd>/.data
  seed, // optional first-run content
})
```

## Conventions / limits (POC)

- Storage is a single JSON file (`server/store.ts`); swap it for SQLite/libsql
  keeping the same op signatures.
- On-page/block editing assumes a `page` collection with a `blocks` field.
- Route files are type-checked by the consuming app (that's where the route-tree
  augmentation lives), so this package's own `tsc` excludes `src/routes`.
