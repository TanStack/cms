---
title: Syndicate to Bluesky
id: bluesky-publish
order: 2
description: "Syndicate published TanStack CMS documents to Bluesky as native posts. Map a collection to a post, control the teaser text, the canonical link, the image or link-card embed, auto-threading for long content, and mentions and tags as rich-text facets. Covers loop prevention and per-document opt-in."
keywords:
  - tanstack cms
  - bluesky syndication
  - at protocol publish
  - app.bsky.feed.post
  - rich text facets
  - threading
---

You publish a blog post in your CMS and want it on Bluesky too, as a real post with a teaser and a link back, not a bare URL. This page sets that up. When a document in a mapped collection is published, the connector writes a native `app.bsky.feed.post` for it.

Make sure you have the connector installed and credentials set first. See [Bluesky (AT Protocol)](../connectors/bluesky).

## Map a collection to a post

Enable a collection under `publish` and give it a link base. Every published document in that collection now syndicates.

```ts
import { defineCms } from '@tanstack/cms-core'
import { createAtprotoConnector } from '@tanstack/cms-connect-atproto'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {
  plugins: [
    createAtprotoConnector({
      publish: {
        post: {
          enabled: true,
          linkBase: 'https://your-site.com/blog',
        },
      },
    }),
  ],
})
```

With no image on the document, the post is a clean teaser with a link card. With an image, the post carries the image and the link rides along in the text.

## Choose the teaser and link

The connector fills the post from the document's fields. You can point it at the exact fields, or let it discover them.

```ts
publish: {
  post: {
    enabled: true,
    textField: 'summary',          // teaser body
    linkBase: 'https://your-site.com/blog',
    slugField: 'slug',             // link is linkBase + slug
    imageField: 'cover',           // attach as an image embed
    langs: ['en'],                 // BCP-47 tags on the post
  },
}
```

When you leave a field out, the connector probes a sensible list and uses the first match:

| What | Field option | Discovery order when omitted |
| --- | --- | --- |
| Teaser body | `textField` | `summary`, `excerpt`, `description`, `subtitle`, `title`, `body` |
| Image embed | `imageField` | `image`, `cover`, `coverImage`, `hero`, `thumbnail`, `ogImage` |
| Slug for the link | `slugField` | `slug` |

For the link you have two choices. Set `linkBase` and the link becomes the base joined with the document's slug. Or set `linkField` to a field that already holds a full URL, which wins over `linkBase`. Markdown in the teaser is stripped to plain text before posting.

## Long content threads itself

A Bluesky post holds up to 300 graphemes. By default the teaser is truncated to fit. Set `thread: true` to split long content into a reply thread instead.

```ts
publish: {
  post: { enabled: true, linkBase: 'https://your-site.com/blog', thread: true },
}
```

The link is appended to the last post in the thread, or added as its own trailing post when it does not fit.

## Mentions, links, and tags become facets

Rich text is handled for you. The connector scans the teaser and records byte-indexed facets, so `@handle` resolves to a real mention, `#tag` becomes a tag, and bare URLs become links. You write plain text; Bluesky renders it live.

## Publishing does not loop

Documents you ingested from Bluesky carry `source: 'inbound'`. The publish handler skips those, so a post you pulled in never gets posted back out. You can mirror an account and syndicate your own writing from the same CMS without a round trip. See [Mirror a Bluesky account](../connectors/bluesky-ingest).

## Syndicate only some documents

Enabling a collection syndicates all of its published documents. For a per-document switch, add a boolean field and gate the publish on it with your own handler:

```ts
import { defineEventHandler } from '@tanstack/cms-core'
import { createAtpClient, publishDocument } from '@tanstack/cms-connect-atproto'

export const syndicatePost = defineEventHandler({
  id: 'syndicate-post',
  on: 'document.published',
  collection: 'post',
  where: (event) => {
    const doc = event.payload as Record<string, unknown> | null
    return doc?.source !== 'inbound' && doc?.syndicate === true
  },
  run: async ({ event }) => {
    const client = await createAtpClient()
    await publishDocument({
      doc: event.payload as never,
      mapping: { enabled: true, linkBase: 'https://your-site.com/blog', thread: true },
      deps: { client },
    })
  },
})
```

This is also how the `connect-atproto` [agent skill](../getting-started/agent-skills) wires things: it adds an `atprotoSyndicate` toggle to your public collections and writes the resulting post URI back to the document.

## Publish one document from the CLI

To post a single document right now, without waiting for a publish event:

```bash
tanstack-cms atproto publish post hello-world
```

It reads the published document, posts it (threading on, link base from `ATP_LINK_BASE`), and prints the resulting `at://` URI. See the [CLI reference](../api/cli#atproto).
