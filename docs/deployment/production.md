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
  Node prints `ExperimentalWarning: SQLite is an experimental feature` once at
  startup on the versions where `node:sqlite` is still flagged experimental. It
  is harmless; silence it with `NODE_OPTIONS=--disable-warning=ExperimentalWarning`,
  or use `createLibsqlStorage` instead.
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
- A readiness probe on `GET /api/cms/v1/health`, and `logger` wired to your
  log pipeline (see [Health checks and logging](#health-checks-and-logging)).
- For more than one instance: shared storage, S3 media, and a shared
  `security.rateLimitStore` (see [Deployment topologies](#deployment-topologies)).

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

`security.maxJsonBytes` bounds bodies read by the CMS HTTP and MCP handlers. Apply a request-body limit at your proxy/runtime for the entire application, including TanStack Start server-function endpoints whose parsing is owned by Start.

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
import { createLibsqlStorage } from '@tanstack/cms-store-libsql'
import { collections, blockTypes } from './schema'

export const cms = defineCms({
  collections,
  blockTypes,
  storage: createLibsqlStorage({
    url: () => process.env.TURSO_DATABASE_URL ?? 'file:.data/cms.db',
    authToken: () => process.env.TURSO_AUTH_TOKEN,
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
import { createS3Media } from '@tanstack/cms-media-s3'
import { collections, blockTypes } from './schema'

export const cms = defineCms({
  collections,
  blockTypes,
  media: createS3Media({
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
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Your `createLibsqlStorage` config (by convention). |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_SESSION_TOKEN`, `S3_REGION` | `createS3Media` (or the `AWS_*` names). |
| AI provider keys (for example `ANTHROPIC_API_KEY`) | Only if your `ai` adapter factories read them. |

`cms.config.ts` is imported by both the browser and the server bundles. Never
read a secret at module level; read it inside a function (an AI adapter
factory, `webhooks[].secret: () => process.env.WEBHOOK_SECRET`, or an
`createS3Media` option function).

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

JSON backup fallbacks also include pending drafts/proposals, audit entries and hashed API keys. Restore a workflow backup into a fresh store with seeding disabled; the importer refuses to overwrite existing workflow state. Keep backups private: they contain unpublished content and authentication records. Database reads use one transaction on stable single-adapter stores; media bytes and commits across multiple adapters are not a coordinated snapshot. Quiesce writes during backups when complete database/media consistency is required. Missing media objects fail the backup rather than silently producing an incomplete archive.

`tanstack-cms export --out content.json` produces a portable export you can
commit, diff, or load into another environment.

## Scheduled publishing

Documents with a due `publishAt` or `unpublishAt` are published or unpublished
the next time the store is used (checked at most once per second). On a site
with steady traffic that is effectively immediate. For exact timing on idle
sites, call `runScheduledPublishing()` from `@tanstack/cms-core/server` on a
schedule, for example from a cron-triggered route or a Nitro scheduled task.

## Health checks and logging

`GET /api/cms/v1/health` needs no credentials. It answers `200` with
`{ "ok": true, "schema": { "current": 7, "latest": 7 } }` when storage answers
a read and its schema is current, and `503` with `{ "ok": false }` otherwise
(for example a schema that needs `tanstack-cms migrate`). The cause goes to the
logger, not the response. Point your load balancer or orchestrator's readiness
probe at it.

Every response from the CMS API handler carries an `x-request-id` header: the
incoming one when it is well-formed (up to 128 letters, digits, `.`, `_`, `:`
or `-`), else a generated UUID. Unexpected errors are logged with that id and
returned as `INTERNAL` with `details.requestId`, so a user's error report can be
matched to a log line.

Failures the server handles itself (webhook deliveries, AI adapter errors,
missing `auth`, unexpected API errors) go to `defineCms({ logger })`, which
defaults to `console`. Any console-compatible object works:

```ts
import pino from 'pino'
import { defineCms } from '@tanstack/cms-core'
import { collections, blockTypes } from './schema'

const log = pino()

export const cms = defineCms({
  collections,
  blockTypes,
  logger: {
    info: (msg, ...details) => log.info({ details }, msg),
    warn: (msg, ...details) => log.warn({ details }, msg),
    error: (msg, ...details) => log.error({ details }, msg),
  },
})
```

## Deployment topologies

### One instance

The defaults are built for this: node:sqlite and local media on one persistent
volume, rate limits and event streams counted in process memory. Nothing else
is required.

### More than one instance (or serverless)

Required:

- **Storage:** `createLibsqlStorage` (node:sqlite is single-host).
- **Media:** `createS3Media` (local media is single-host).
- **Rate limits:** a shared `security.rateLimitStore`. The default limiter
  counts per process and resets on restart, so behind a load balancer with N
  instances a client gets N times the limit, and on serverless platforms the
  limits barely apply. In production, the CMS logs a one-time warning when
  rate limits or webhooks are in use without a shared store.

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

Rate limits key on `x-forwarded-for` (or `x-real-ip`, `cf-connecting-ip`), so
run behind a proxy that overwrites it, or set `security.clientIp` to read the
client address your platform provides. If your proxy rewrites `Host`, set
`security.trustForwardedHost: true` so the CSRF check accepts
`X-Forwarded-Host`.

Per instance, by design:

- **Event streams** (`/api/cms/v1/events`): events are published in-process,
  so a client only sees changes written by the instance it is connected to,
  and `security.eventStreams` caps connections per instance. Use webhooks (or
  your own pub/sub fed by them) for cross-instance fan-out.
- **Scheduled publishing** runs on whichever instance touches the store; it is
  idempotent, so several instances running it is safe.

### Webhooks are durable

Webhooks ride the same transactional outbox as async event handlers: each
matching delivery is enqueued in the commit transaction and then delivered by
the dispatcher, with per-delivery retries (network errors, `429`, and `5xx`,
backing off up to `events.maxAttempts`) and a 10 second timeout each. A
delivery still pending when the process exits is **not** lost — the next
dispatcher sweep (or restart) picks it up. A delivery that exhausts its retries
is **dead-lettered** (inspect with `listDeadLetterEvents()`), and a
non-retryable `4xx` dead-letters immediately; each failed attempt is logged
through `logger.warn`. Delivery is at-least-once, so make receivers idempotent
(the `x-cms-delivery` header is stable per delivery). Webhooks require a
storage adapter with the outbox (`sqlite`/`libsql`/`d1`/`postgres`); the
read-only `markdown` adapter enqueues nothing. In `events.dispatch: 'manual'`
mode, run `runEventDispatch()` (a worker or cron) to drain deliveries.

## Search engines

Set `seo.siteUrl`. Collections with a `path` function appear in
`/sitemap.xml` (published, not `noindex`), and `/robots.txt` disallows the
admin. A single sitemap file is generated; very large sites (over 50,000 URLs)
should serve their own sitemap index from a custom route.
