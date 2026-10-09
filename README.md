# TanStack CMS

An agent-native, schema-as-code CMS for [TanStack Start](https://tanstack.com/start).
Developers define content in TypeScript; editors get a full admin UI; AI agents
(an in-app content agent, external MCP clients, and in-page WebMCP tools) work on
the same content through the same operations, and every agent write goes through
a human review queue.

```bash
# in a TanStack Start app
pnpm add @tanstack/cms-core @tanstack/cms-ui-react
pnpm add -D @tanstack/cms-cli
pnpm exec tanstack-cms init
```

Read the docs at [tanstack.com/cms](https://tanstack.com/cms), starting with the
[quick start](./docs/getting-started/quick-start.md).

## Features

- **Schema as code, typed end to end.** One `defineCms` config drives the
  validation schema, admin forms, block editor, public renderer, agent tool
  schemas, the HTTP API, and the typed client. Field types include text,
  markdown, richtext, relations, blocks, group, array, slug, select, dates,
  json, and more, with validation (functions or Standard Schema), unique and
  indexed fields, and async hooks.
- **Publishing workflow.** Drafts of published documents, revisions with
  restore, scheduled publish and unpublish, optimistic concurrency, referential
  integrity, bulk actions, and a review queue for authors and agents.
- **Secure by default.** No implicit admin in production. Built-in `viewer`,
  `author`, `editor`, and `admin` roles plus custom roles, per-collection and
  per-field access, scoped API keys, CSRF checks, rate limits, upload limits,
  and SVG sanitization. Bring any identity provider through `auth.getUser`.
- **Pluggable storage and media.** node:sqlite out of the box, libSQL/Turso via
  `@tanstack/cms-store-libsql`; local disk or S3/R2 via
  `@tanstack/cms-media-s3`. Image resizing and WebP/AVIF with `sharp`.
- **A versioned API.** `/api/cms/v1` with an OpenAPI document, structured error
  codes, and `@tanstack/cms-client`, a typed fetch client inferred from your
  config.
- **Agents, your choice of model.** Pass `@tanstack/ai` adapters for text and
  images; the conversational agent, on-page AI editing, and AI images appear
  only when they are configured. `/api/mcp` serves the CMS to any MCP client.
- **SEO built in.** Sitemap, robots.txt, redirects, OpenGraph and JSON-LD
  helpers, and signed webhooks on publish, unpublish, and delete.
- **Routes from a package.** The admin, public pages, and API endpoints mount
  into your Start app with `cmsVirtualRoutes()`. Move the admin under a base
  path, override any route with your own file, or drop it.
- **A CLI.** `tanstack-cms init`, `migrate`, `seed`, `export`, `import`, and
  `backup`.

## Packages

| Package                                                 | Description                                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`@tanstack/cms-core`](./packages/core)                 | The engine: `defineCms`, schema, roles, storage and media adapters, workflow, SEO, webhooks. No React. |
| [`@tanstack/cms-api`](./packages/api)                   | Operations registry, TanStack Start server functions, the HTTP handler, and the MCP server.            |
| [`@tanstack/cms-ui-react`](./packages/ui-react)         | The React admin and public UI, the route set, and the Vite plugin.                                     |
| [`@tanstack/cms-client`](./packages/client)             | Typed fetch client for the HTTP API.                                                                   |
| [`@tanstack/cms-store-libsql`](./packages/store-libsql) | libSQL / Turso storage adapter.                                                                        |
| [`@tanstack/cms-media-s3`](./packages/media-s3)         | S3-compatible media adapter (AWS S3, Cloudflare R2, MinIO, B2).                                        |
| [`@tanstack/cms-cli`](./packages/cli)                   | The `tanstack-cms` command line.                                                                       |

## A minimal app

```ts
// src/cms.config.ts
import { defineCms, defineCollection } from '@tanstack/cms-core'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  path: (_doc, id) => `/post/${id}`,
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'body', label: 'Body', type: 'markdown' },
  ],
})

export const cms = defineCms({ collections: { post }, blockTypes: [] })

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({ router: { virtualRouteConfig: cmsVirtualRoutes() } }),
    nitro(),
    viteReact(),
  ],
})
```

Import `./cms.config` from your router so the model is registered, then start
the dev server: the admin is at `/content`.

## Examples

| Example                                                                                                                                                                                              | What it shows                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [`blog`](./examples/blog)                                                                                                                                                                            | The reference app: posts, pages, blocks, AI editing, and the Playwright suite.                           |
| [`blog-voting`](./examples/blog-voting)                                                                                                                                                              | Extending the CMS with your own collections and routes (votes on posts).                                 |
| [`payload-after`](./examples/payload-after), [`astro-starlight-after`](./examples/astro-starlight-after), [`emdash-after`](./examples/emdash-after), [`wordpress-after`](./examples/wordpress-after) | Sites migrated from Payload, Astro Starlight, EmDash, and WordPress, each next to its `*-before` source. |

## Migration skills

Each migration is an agent skill that discovers the source, scaffolds the
TanStack CMS app, maps collections, fields, and blocks, migrates content,
verifies parity, and writes a gap report:

- [`payload-to-tanstack-cms`](./.claude/skills/payload-to-tanstack-cms/SKILL.md): Lexical rich text over the Payload REST API.
- [`astro-starlight-to-tanstack-cms`](./.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md): Markdown and MDX files on disk.
- [`emdash-to-tanstack-cms`](./.claude/skills/emdash-to-tanstack-cms/SKILL.md): Portable Text from an EmDash seed file.
- [`wordpress-to-tanstack-cms`](./.claude/skills/wordpress-to-tanstack-cms/SKILL.md): Gutenberg and classic HTML from a WXR export.

See [migration overview](./docs/migration/overview.md).

## Developing this repo

```bash
pnpm install
pnpm dev            # examples/blog on http://localhost:3003
pnpm test:pr        # lint, types, unit tests, builds for affected packages
pnpm test:e2e       # Playwright against examples/blog
pnpm test:pack      # install the packed tarballs into a fresh app
pnpm test:coverage  # per-package coverage with thresholds
```

The blog example reads AI keys from `examples/blog/.env.local` (git-ignored):
`ANTHROPIC_API_KEY` for text agents and `GEMINI_API_KEY` for images. Without
them the AI features stay hidden. Content persists to `examples/blog/.data/`,
seeded on first run.

Releases are cut with Changesets; see [RELEASING.md](./RELEASING.md).

## License

MIT
