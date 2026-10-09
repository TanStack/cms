---
title: Deploying to Production
id: production
order: 1
description: "Run a TanStack CMS app in production: authentication, storage (node:sqlite or Turso), media (local disk or S3/R2), environment variables, Docker, backups, scheduled publishing, and scaling to multiple instances."
keywords:
  - tanstack cms
  - deployment
  - production
  - docker
  - turso
  - libsql
  - s3
  - r2
  - backups
  - environment variables
---

A TanStack CMS app is a TanStack Start app. You build it with `vite build` and
run the Nitro server output with Node. This guide covers what changes when it
leaves your laptop.

## Checklist

- Node **22.13 or newer** (the default storage uses the built-in `node:sqlite`).
- An `auth` configuration. Without it, production builds have **no admin
  access at all** (see [Authentication](#authentication)).
- A persistent home for content: a mounted volume for `node:sqlite`, or a
  Turso / libSQL database.
- A persistent home for media: the same volume, or an S3-compatible bucket.
- `seo.siteUrl` set, so the sitemap, robots.txt, and canonical URLs use your
  real origin.
- Secrets (AI keys, webhook secrets, S3 keys, the MCP key) supplied as
  environment variables and read lazily in `cms.config.ts`.
- `sharp` installed if you want resized WebP/AVIF images.
- A backup schedule (`tanstack-cms backup`).

## Build and run

```bash
pnpm build                      # vite build -> .output/
NODE_ENV=production node .output/server/index.mjs
```

The server listens on `PORT` (default `3000`). Run `tanstack-cms migrate` as a
release step if you want schema migrations to happen before traffic arrives;
otherwise they run automatically the first time the store is opened.

## Authentication

With no `auth` in `defineCms`, every request is treated as a local admin
**only** when `NODE_ENV` is `development` or `test`, or `dev: true` is set. A production
build without `auth` disables admin access, MCP, and every write, and logs a
warning once. Connect your identity provider through `auth.getUser`:

```ts
import { defineCms } from '@tanstack/cms-core'
import { collections, blockTypes } from './schema'
import { getUserFromRequest } from './auth'

export const cms = defineCms({
  collections,
  blockTypes,
  auth: {
    async getUser({ request }) {
      const user = await getUserFromRequest(request)
      return user ? { id: user.id, name: user.name, role: user.role } : null
    },
  },
})
```

Roles, collection access, and API keys are covered in
[Authentication & Authorization](../architecture/authentication.md).
`createMockAuth()` is for demos only; it signs no one in under production.

Writes authenticated by a cookie must come from the same origin. If the admin
is served from a different origin than the API, list it in
`security.allowedOrigins`.

## Storage

### Single server: node:sqlite (default)

With no `storage` option, content lives in `<dataDir>/cms.db`. `dataDir`
resolves to the `dataDir` config option, then `$CMS_DATA_DIR`, then
`<cwd>/.data`. Point it at a persistent volume:

```bash
CMS_DATA_DIR=/var/lib/cms node .output/server/index.mjs
```

SQLite runs in WAL mode in a single process. This is the simplest and fastest
option (reads of a single document take microseconds, admin list pages about a
millisecond at 100k documents), but it ties the CMS to one machine and one
disk.

### Serverless or multiple instances: Turso / libSQL

Use `@tanstack/cms-store-libsql` when instances don't share a disk:

```bash
pnpm add @tanstack/cms-store-libsql @libsql/client
```

```ts
import { defineCms } from '@tanstack/cms-core'
import { libsqlStorage } from '@tanstack/cms-store-libsql'
import { collections, blockTypes } from './schema'

export const cms = defineCms({
  collections,
  blockTypes,
  storage: libsqlStorage({
    url: process.env.TURSO_DATABASE_URL ?? 'file:.data/cms.db',
    authToken: process.env.TURSO_AUTH_TOKEN,
  }),
})
```

Pass `syncUrl` to keep an embedded replica (a local file that syncs with the
remote database) for fast reads on long-running servers.

Both adapters run the same versioned migrations. Check them with
`tanstack-cms migrate --status`.

## Media

### Local disk (default)

Uploads go to `<dataDir>/uploads` and are served from `/api/media/<id>`. Keep
that directory on the same persistent volume as the database.

### S3, Cloudflare R2, MinIO, Backblaze B2

```bash
pnpm add @tanstack/cms-media-s3
```

```ts
import { defineCms } from '@tanstack/cms-core'
import { s3Media } from '@tanstack/cms-media-s3'
import { collections, blockTypes } from './schema'

export const cms = defineCms({
  collections,
  blockTypes,
  media: s3Media({
    bucket: 'my-cms-media',
    // Cloudflare R2: https://<account-id>.r2.cloudflarestorage.com
    endpoint: () => process.env.S3_ENDPOINT,
    // Optional CDN or public bucket URL; /api/media/<id> then redirects to it.
    publicUrl: () => process.env.MEDIA_PUBLIC_URL,
  }),
})
```

Credentials come from `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (or the
`AWS_*` equivalents) and the region from `S3_REGION` / `AWS_REGION` (default
`auto`, which is what R2 expects). Options can be functions, so they are read
on the server only.

### Image transforms

`/api/media/<id>?w=800&format=auto` resizes and re-encodes images when the
optional `sharp` dependency is installed. Without it, the original bytes are
served. Responses carry long-lived cache headers, so put a CDN in front of
`/api/media` for busy sites.

```bash
pnpm add sharp
```

Uploads are limited to 10 MiB by default (`uploads.maxBytes`), file types are
checked by their bytes rather than their extension, and SVGs are sanitized
(`uploads.allowSvg: false` rejects them).

## Environment variables

| Variable | Used by |
| --- | --- |
| `NODE_ENV=production` | Turns on secure defaults (no implicit admin). |
| `PORT` | The Nitro server port. |
| `CMS_DATA_DIR` | Default `dataDir` for `cms.db` and `uploads/`. |
| `CMS_MCP_API_KEY` | Shared key for `/api/mcp`, acting as `mcp.apiKeyRole` (default `author`). Prefer per-agent API keys. |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Your `libsqlStorage` config (by convention). |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_SESSION_TOKEN`, `S3_REGION` | `s3Media` (or the `AWS_*` names). |
| AI provider keys (for example `ANTHROPIC_API_KEY`) | Only if your `ai` adapter factories read them. |

`cms.config.ts` is imported by both the browser and the server bundles. Never
read a secret at module level; read it inside a function (an AI adapter
factory, `webhooks[].secret: () => process.env.WEBHOOK_SECRET`, or an
`s3Media` option function).

## Docker

```dockerfile
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
ENV CMS_DATA_DIR=/data
COPY --from=build /app/.output ./.output
VOLUME /data
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
```

Mount `/data` on a persistent volume when you use the default node:sqlite
storage and local media. With Turso and S3 the container is stateless.

## Backups

```bash
npx tanstack-cms backup --out backups/$(date +%F)
```

`backup` writes a consistent SQLite snapshot (`database.sqlite`) when the
storage adapter supports it, or a full JSON export with revisions
(`content.json`) otherwise (for example a remote Turso database, which Turso
also backs up itself). Every media object is copied to `media/`, and a
`manifest.json` records what was taken. Restore a JSON export with
`tanstack-cms import <file> --mode replace --yes`.

`tanstack-cms export --out content.json` produces a portable export you can
commit, diff, or load into another environment.

## Scheduled publishing

Documents with a due `publishAt` or `unpublishAt` are published or unpublished
the next time the store is used (checked at most once per second). On a site
with steady traffic that is effectively immediate. For exact timing on idle
sites, call `runScheduledPublishing()` from `@tanstack/cms-core/server` on a
schedule, for example from a cron-triggered route or a Nitro scheduled task.

## In-memory state

Two protections keep their state in process memory by default. That's fine
for one instance, but know what it means:

- **Rate limits** (`security.rateLimits`) count per instance and reset on
  restart. Behind a load balancer with N instances, a client effectively gets
  N times the limit. On serverless platforms, where instances are short-lived,
  the limits barely apply. Use a shared `security.rateLimitStore` (below) for
  any public deployment with more than one instance.
- **Event stream caps** (`security.eventStreams`) count open
  `/api/cms/v1/events` connections per instance. Events are also published
  in-process, so a client only sees changes written by the instance it's
  connected to.

## Running more than one instance

- **Storage:** use `libsqlStorage` (node:sqlite is single-host).
- **Media:** use `s3Media` (local media is single-host).
- **Rate limits:** the default limiter keeps counters in process memory, so
  each instance enforces its own limits. Pass a shared store:

```ts
import { defineCms } from '@tanstack/cms-core'
import { collections, blockTypes } from './schema'
import { redis } from './redis'

export const cms = defineCms({
  collections,
  blockTypes,
  security: {
    rateLimitStore: {
      async hit(key, windowMs) {
        const count = await redis.incr(key)
        if (count === 1) await redis.pexpire(key, windowMs)
        return count
      },
    },
  },
})
```

Rate limits key on `x-forwarded-for` (or `cf-connecting-ip`), so run behind a
proxy that sets it.

## Search engines

Set `seo.siteUrl`. Collections with a `path` function appear in
`/sitemap.xml` (published, not `noindex`), and `/robots.txt` disallows the
admin. A single sitemap file is generated; very large sites (over 50,000 URLs)
should serve their own sitemap index from a custom route.
