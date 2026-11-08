---
title: Mirror a Bluesky account
id: bluesky-ingest
order: 3
description: "Ingest a Bluesky actor's posts into a TanStack CMS collection. Backfill a public account once from the CLI, keep it synced on a schedule with the connector plugin, and optionally rehost media into your own store. Covers repo vs feed mode, rkey-keyed idempotent upserts, and the inbound document shape."
keywords:
  - tanstack cms
  - bluesky ingest
  - at protocol source
  - backfill
  - live sync
  - blob rehosting
---

You want a Bluesky account's posts inside your CMS: searchable, renderable, and sitting next to the rest of your content. The connector pulls an actor's posts into a collection, once to catch up and then on a schedule to stay current.

Reading public posts needs no login, so you can backfill any public account right away. Set up the connector first if you have not: see [Bluesky (AT Protocol)](../connectors/bluesky). Ingested posts land in an `atproto_posts` collection, whose fields are listed on that page.

## Backfill a public account

The fastest way to catch up is the CLI. It pulls the account's posts, maps them to documents, and writes two files you then import.

```bash
# Pull every public post by a handle
tanstack-cms atproto pull --handle alice.bsky.social --collection atproto_posts

# Load the result into your CMS
tanstack-cms import atp-documents.json
```

`pull` writes `atp-ir.jsonl` (the normalized records) and `atp-documents.json` (the CMS documents), and prints the exact `import` command to run. Use `--did` instead of `--handle` to pull by DID, `--max <n>` to cap the count, and `--out <dir>` to choose where the files go. See the [CLI reference](../api/cli#atproto).

To backfill from code instead, call `backfillToDocuments(client, { actor })` and upsert the documents yourself.

## Keep it synced

For an account that keeps posting, add a `sync` source to the plugin. A cron handler pulls new posts and upserts them, advancing a per-source watermark so each run only fetches what is new.

```ts
import { defineCms } from '@tanstack/cms-core'
import { createAtprotoConnector } from '@tanstack/cms-connect-atproto'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {
  plugins: [
    createAtprotoConnector({
      sync: [
        { actor: 'alice.bsky.social', collection: 'atproto_posts' },
      ],
      syncSchedule: '*/15 * * * *', // default: every 15 minutes, UTC
    }),
  ],
})
```

Each source takes an `actor` and a target `collection`, plus optional `limit` (page size, default 50) and `recordCollection` (the record type, default `app.bsky.feed.post`). You can list several sources, and they all run in one pass.

To run an incremental pass by hand instead of on a schedule, use the CLI:

```bash
tanstack-cms atproto sync --handle alice.bsky.social --since 2026-11-01T00:00:00Z
```

## Re-running is safe

Every document's id is the post's `rkey`, which is stable within a repo. Importing or syncing the same post again updates the existing document instead of creating a copy, so backfill and sync are idempotent. Each ingested document is marked `source: 'inbound'`, which keeps the [publish side](../connectors/bluesky-publish) from posting it back to Bluesky.

## Copy media into your own store

By default, an ingested post's embeds reference the blob on Bluesky's server. To serve media from your own store instead, rehost it: pass a `rehost` upload handler to the orchestration functions. It downloads each blob, deduplicates by SHA-256, and rewrites the embed to your canonical URL.

```ts
import { syncToDocuments } from '@tanstack/cms-connect-atproto'

const { documents } = await syncToDocuments(client, {
  actor: 'alice.bsky.social',
  rehost: {
    // Your media store's upload function.
    uploadMediaBytes: async (bytes, { filename, hintMime }) => {
      const asset = await media.put(bytes, { filename, mime: hintMime })
      return { id: asset.id, url: asset.url, mime: asset.mime, ext: asset.ext }
    },
  },
})
```

The same `rehost` option works with `backfillToDocuments` and `recordsToDocuments`.

## Repo mode vs feed mode

Backfill reads one of two ways, set with `--mode`:

- `repo` (default): the actor's own records straight from their repository. Their authored posts.
- `feed`: the author-feed view, the same list the Bluesky app shows on a profile.

```bash
tanstack-cms atproto pull --handle alice.bsky.social --mode feed
```

Use `repo` when you want exactly what the account wrote. Use `feed` when you want what a visitor sees on the profile.
