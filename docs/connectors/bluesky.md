---
title: Bluesky (AT Protocol)
id: bluesky
order: 1
description: "Connect TanStack CMS to Bluesky and the AT Protocol in both directions: syndicate published documents as native posts, and mirror an actor's feed into a collection. Covers install, the optional @atproto/api peer, app-password credentials, the one-call createAtprotoConnector plugin, and the atproto_posts collection."
keywords:
  - tanstack cms
  - bluesky
  - at protocol
  - atproto
  - createAtprotoConnector
  - syndication
  - cms-connect-atproto
---

You have content in your CMS and an audience on Bluesky. Or you have a Bluesky account whose posts you want to keep as content in your CMS. The `@tanstack/cms-connect-atproto` connector does both, so a published document can fan out to Bluesky as a native post, and a Bluesky feed can flow back in as documents.

The connector runs in two directions, and you can turn on either one or both:

- **Publish (outbound).** When a document is published, post a teaser plus a link back to Bluesky. See [Syndicate to Bluesky](../connectors/bluesky-publish).
- **Source (inbound).** Pull an actor's repo or feed into a collection, once or on a schedule, rehosting media into your own store. See [Mirror a Bluesky account](../connectors/bluesky-ingest).

## Install

Add the connector, plus the official `@atproto/api` SDK. The SDK is an optional peer: the connector's pure logic (text, facets, mapping) builds and tests without it, and it is only loaded when a live client talks to a server.

```bash
npm install @tanstack/cms-connect-atproto @atproto/api
```

## Get credentials

Publishing needs a login. Reading public data does not.

1. In the Bluesky app, open **Settings, App Passwords** and create one. Use the app password, never your account password.
2. Put the handle (or email) and app password in your environment:

```bash
# .env
ATP_IDENTIFIER=you.bsky.social
ATP_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx
```

Without these, the client connects anonymously and is read-only, which is enough to backfill any public account. With them, it can post.

| Variable | Used for | Default |
| --- | --- | --- |
| `ATP_IDENTIFIER` | Login handle or email (publishing) | none (anonymous) |
| `ATP_APP_PASSWORD` | Bluesky app password (publishing) | none (anonymous) |
| `ATP_SERVICE` | PDS or entryway URL | `https://bsky.social` |
| `ATP_LINK_BASE` | Canonical URL base for the link back | none |

## Wire the plugin

Pass `createAtprotoConnector(config)` to your runtime config. It registers the publish and sync event handlers for you, so you never hand-write a `defineEventHandler`. It has no collections or routes, so it goes in the runtime config only, not in `cms.definition.ts`.

```ts
// src/cms.config.ts
import { defineCms } from '@tanstack/cms-core'
import { createAtprotoConnector } from '@tanstack/cms-connect-atproto'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {
  plugins: [
    createAtprotoConnector({
      // Outbound: syndicate the `post` collection.
      publish: {
        post: { enabled: true, linkBase: 'https://your-site.com/blog' },
      },
      // Inbound: mirror an account into `atproto_posts` every 15 minutes.
      sync: [{ actor: 'alice.bsky.social', collection: 'atproto_posts' }],
    }),
  ],
})
```

Credentials come from the environment by default. You can also pass `identifier` and `appPassword` on the config object if you keep secrets elsewhere.

## The `atproto_posts` collection

Inbound posts need somewhere to land. The connector maps each record to a document shaped for an `atproto_posts` collection. Add it to your definition (the fields below match what ingest writes):

```ts
// src/cms.definition.ts
import { defineCollection } from '@tanstack/cms-core'

export const atprotoPosts = defineCollection({
  name: 'atproto_posts',
  label: 'Bluesky Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'text', label: 'Text', type: 'markdown', defaultValue: '' },
    { name: 'atUri', label: 'AT URI', type: 'url' },
    { name: 'cid', label: 'CID', type: 'text', defaultValue: '' },
    { name: 'authorDid', label: 'Author DID', type: 'text', defaultValue: '' },
    { name: 'authorHandle', label: 'Author Handle', type: 'text', defaultValue: '' },
    { name: 'postedAt', label: 'Posted At', type: 'datetime' },
    { name: 'replyParentUri', label: 'Reply Parent URI', type: 'url' },
    {
      name: 'source',
      label: 'Source',
      type: 'select',
      options: ['inbound', 'outbound'],
      defaultValue: 'inbound',
    },
    { name: 'embeds', label: 'Embeds', type: 'json' },
    { name: 'published', label: 'Published', type: 'boolean', defaultValue: true },
  ],
})
```

The document id is the post's `rkey`, which is stable within a repo, so re-importing the same post updates it instead of making a duplicate. Ingested documents carry `source: 'inbound'`, which the publish side uses to avoid re-posting something it just pulled in.

## Prefer the CLI?

You can try both directions without wiring the plugin. The `tanstack-cms atproto` command verifies credentials, pulls a feed to files you then `import`, and publishes a single document now. See the [CLI reference](../api/cli#atproto).

## Where next

- [Syndicate to Bluesky](../connectors/bluesky-publish): map a collection to a post, control the teaser, link, image, threading, and mentions.
- [Mirror a Bluesky account](../connectors/bluesky-ingest): backfill once, sync on a schedule, and rehost media.
- The connector is also packaged as the `connect-atproto` [agent skill](../getting-started/agent-skills), which scaffolds the collection and handlers for you.
