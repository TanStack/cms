# @tanstack/cms-connect-atproto

A bidirectional [AT Protocol](https://atproto.com) (Bluesky) connector for TanStack CMS. It runs in two directions, and you can turn on either one or both:

- **Publish (outbound):** when a document is published, post a teaser plus a canonical link to Bluesky as a native `app.bsky.feed.post`, with an image or link-card embed and auto-threading for long content.
- **Source (inbound):** pull an actor's repo or feed into a collection, once or on a schedule, rehosting media into your own store.

## Install

```bash
npm install @tanstack/cms-connect-atproto @atproto/api
```

`@atproto/api` is an optional peer. The connector's pure logic builds and tests without it; it is loaded only when a live client talks to a server.

## Quick start

Pass `createAtprotoConnector(config)` to your runtime config. It wires the publish and sync event handlers for you. It has no collections or routes, so it goes in the runtime config, not in `cms.definition.ts`.

```ts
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

Publishing needs a Bluesky app password (Settings, App Passwords). Set `ATP_IDENTIFIER` and `ATP_APP_PASSWORD` in your environment. Reading public data needs no login.

## Credentials

| Variable           | Used for                             | Default               |
| ------------------ | ------------------------------------ | --------------------- |
| `ATP_IDENTIFIER`   | Login handle or email (publishing)   | none (anonymous)      |
| `ATP_APP_PASSWORD` | Bluesky app password (publishing)    | none (anonymous)      |
| `ATP_SERVICE`      | PDS or entryway URL                  | `https://bsky.social` |
| `ATP_LINK_BASE`    | Canonical URL base for the link back | none                  |

## CLI

```bash
tanstack-cms atproto connect                                   # verify credentials
tanstack-cms atproto pull --handle alice.bsky.social           # backfill to files, then import
tanstack-cms atproto publish post hello-world                  # publish one document now
```

## Documentation

- [Bluesky (AT Protocol)](https://tanstack.com/cms/latest/docs/connectors/bluesky): install, credentials, the plugin, and the `atproto_posts` collection.
- [Syndicate to Bluesky](https://tanstack.com/cms/latest/docs/connectors/bluesky-publish): map a collection to a post, teaser, link, image, threading, and facets.
- [Mirror a Bluesky account](https://tanstack.com/cms/latest/docs/connectors/bluesky-ingest): backfill, scheduled sync, and media rehosting.

Beyond the one-call factory, the lower-level functions (`publishDocument`, `docToPostPlan`, `syncToDocuments`, `backfillToDocuments`, and the pure facet, grapheme, and mapping helpers) are all exported for custom wiring.
