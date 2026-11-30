import { defineSkill } from '../engine/define'

export const atprotoConnectorSkill = defineSkill({
  id: '@tanstack/skill-connect-atproto',
  slug: 'connect-atproto',
  version: '0.1.0',
  replacesWpPlugins: [
    'jetpack',
    'jetpack-publicize',
    'wp-to-buffer',
    'nextscripts-snap',
    'blog2social',
    'social-media-share-buttons',
  ],
  description:
    'Bidirectional AT Protocol (Bluesky) connector: syndicate published documents as native posts (teaser + canonical link, media embeds, auto-threading) and ingest an actor’s repo/feed as a content source via one-time backfill and an ongoing live sync. Powered by @tanstack/cms-connect-atproto.',
  collections: [
    {
      name: 'atproto_posts',
      label: 'Bluesky Posts',
      titleField: 'title',
      bodyField: 'text',
      description:
        'Posts mirrored from or syndicated to AT Protocol. Inbound records (source="inbound") are imported from a feed; outbound records track what this CMS published.',
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'text', label: 'Text', type: 'markdown', defaultValue: '' },
        {
          name: 'atUri',
          label: 'AT URI',
          type: 'url',
          description: 'at:// URI of the post record.',
        },
        { name: 'cid', label: 'CID', type: 'text', defaultValue: '' },
        {
          name: 'authorDid',
          label: 'Author DID',
          type: 'text',
          defaultValue: '',
        },
        {
          name: 'authorHandle',
          label: 'Author Handle',
          type: 'text',
          defaultValue: '',
        },
        { name: 'postedAt', label: 'Posted At', type: 'datetime' },
        { name: 'replyParentUri', label: 'Reply Parent URI', type: 'url' },
        {
          name: 'source',
          label: 'Source',
          type: 'select',
          options: ['inbound', 'outbound'],
          defaultValue: 'inbound',
        },
        {
          name: 'embeds',
          label: 'Embeds',
          type: 'json',
          description: 'Normalized embed refs (images/video/external).',
        },
        {
          name: 'published',
          label: 'Published',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    },
  ],
  fieldMixins: [
    {
      name: 'atprotoSyndicate',
      targetCollections: 'public',
      field: {
        name: 'atprotoSyndicate',
        label: 'Syndicate to Bluesky',
        type: 'boolean',
        defaultValue: false,
        description:
          'When enabled, publishing this document posts a teaser + link to Bluesky.',
      },
    },
    {
      name: 'atprotoUri',
      targetCollections: 'public',
      field: {
        name: 'atprotoUri',
        label: 'Bluesky Post URI',
        type: 'url',
        description:
          'Sync state: the at:// URI of the syndicated post (written back after publish).',
      },
    },
  ],
  events: [
    {
      id: 'skill.connect_atproto.publish',
      on: 'document.published',
      description:
        'On publish, syndicate documents opted in via atprotoSyndicate to Bluesky as a native post, then write the resulting at:// URI back to atprotoUri. Imported (source="inbound") documents are never re-posted, preventing a round-trip loop.',
      handlerTemplate: `import { defineEventHandler } from '@tanstack/cms-core'
import { createAtpClient, publishDocument } from '@tanstack/cms-connect-atproto'

// Syndicate published documents to Bluesky. Loop-safe: the dispatcher's default
// maxDepth:0 means this write-back never refires, and the source==='inbound'
// guard keeps imported posts from being re-published.
export const onDocumentPublishedToAtproto = defineEventHandler({
  id: 'skill.connect_atproto.publish',
  on: 'document.published',
  async run(ctx) {
    const doc = (ctx.event.payload ?? {}) as Record<string, any>
    if (!doc.atprotoSyndicate) return
    if (doc.source === 'inbound') return

    const client = await createAtpClient({
      identifier: process.env.ATP_IDENTIFIER,
      appPassword: process.env.ATP_APP_PASSWORD,
    })
    const result = await publishDocument({
      doc,
      mapping: {
        enabled: true,
        linkBase: process.env.ATP_LINK_BASE,
        thread: true,
      },
      deps: { client },
    })

    if (result.uri && ctx.event.collection && ctx.event.documentId) {
      await ctx.cms.updateDocument(ctx.event.collection, ctx.event.documentId, {
        atprotoUri: result.uri,
      })
    }
  },
})
`,
    },
    {
      id: 'skill.connect_atproto.sync',
      on: 'cron',
      schedule: '*/15 * * * *',
      collection: 'atproto_posts',
      description:
        'Every 15 minutes, pull new posts from the configured actor (ATP_SYNC_ACTOR) and upsert them into atproto_posts. Upsert is keyed by the record rkey, so repeated runs are idempotent.',
      handlerTemplate: `import { defineEventHandler } from '@tanstack/cms-core'
import { createAtpClient, syncToDocuments } from '@tanstack/cms-connect-atproto'

// Live sync: pull recent posts for ATP_SYNC_ACTOR into the mirror collection.
// createDocument is an upsert keyed by the AT rkey, so this is idempotent.
export const onCronSyncAtproto = defineEventHandler({
  id: 'skill.connect_atproto.sync',
  on: 'cron',
  schedule: '*/15 * * * *',
  async run(ctx) {
    const actor = process.env.ATP_SYNC_ACTOR
    if (!actor) return
    const collection = process.env.ATP_SYNC_COLLECTION ?? 'atproto_posts'

    const client = await createAtpClient()
    const { documents } = await syncToDocuments(client, {
      actor,
      maxRecords: 50,
    })
    for (const { id, doc } of documents) {
      await ctx.cms.createDocument(collection, id, doc)
    }
  },
})
`,
    },
  ],
  schedules: [
    {
      id: 'atproto-weekly-syndication',
      title: 'Weekly Bluesky Syndication Summary',
      kind: 'report',
      mode: 'snapshot',
      cron: '0 9 * * 1',
      definition: {
        version: 1,
        initialState: {},
        rootIds: ['root'],
        nodes: [
          {
            id: 'root',
            type: 'stack',
            props: { gap: 'md' },
            children: ['header', 'postsTable'],
          },
          {
            id: 'header',
            type: 'text',
            props: {
              text: 'Posts syndicated to and ingested from Bluesky this week.',
            },
            children: [],
          },
          {
            id: 'postsTable',
            type: 'table',
            props: {
              columns: ['title', 'source', 'authorHandle', 'postedAt', 'atUri'],
            },
            children: [],
            dataSource: `const rows = await cms.query('atproto_posts', { limit: 50 }); return rows.items.map(r => r.doc);`,
          },
        ],
      },
    },
  ],
  agentTools: ['publishToBluesky', 'syncBlueskyFeed', 'queryBlueskyPosts'],
  skillMarkdown: `# @tanstack/skill-connect-atproto

A bidirectional [AT Protocol](https://atproto.com) (Bluesky) connector, powered by
\`@tanstack/cms-connect-atproto\`.

## Capabilities
1. **Publish (outbound).** A \`document.published\` handler posts opted-in documents
   (\`atprotoSyndicate: true\`) to Bluesky as a native \`app.bsky.feed.post\` — a teaser
   (≤300 graphemes) plus a canonical link back, with an image embed when the document
   has one and auto-threading for long content. The resulting \`at://\` URI is written
   back to \`atprotoUri\`.
2. **Source (inbound).** A \`cron\` handler and the \`atproto pull\` CLI command ingest an
   actor's repo/feed into the \`atproto_posts\` collection, rehosting blobs into the CMS
   media store with SHA-256 dedup. Upserts are keyed by the record \`rkey\`, so backfill
   and live sync are idempotent.
3. **Loop-safe.** The dispatcher's default \`maxDepth: 0\` means the publish write-back
   never refires, and the \`source === 'inbound'\` guard stops imported posts from being
   re-published.

## Configuration (environment)
- \`ATP_IDENTIFIER\` — your handle or email (publishing).
- \`ATP_APP_PASSWORD\` — a Bluesky **app password** (Settings → App Passwords).
- \`ATP_LINK_BASE\` — canonical URL base used to build the link back (e.g. \`https://site.com/blog\`).
- \`ATP_SYNC_ACTOR\` — handle or DID to ingest in the live-sync cron handler.
- \`ATP_SYNC_COLLECTION\` — target collection for sync (default \`atproto_posts\`).

## Usage
\`\`\`sh
# Verify credentials
tanstack-cms atproto connect
# One-time backfill of a public account into atproto_posts
tanstack-cms atproto pull --handle someone.bsky.social --collection atproto_posts
# Publish a single document now
tanstack-cms atproto publish posts hello-world
\`\`\`
`,
})
