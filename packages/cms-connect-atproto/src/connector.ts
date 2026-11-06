/**
 * The one-call factory: `createAtprotoConnector(config)` returns a core
 * `CmsPlugin` that wires the publish and sync paths into durable event
 * handlers, so apps never have to hand-write `defineEventHandler` calls.
 *
 * It composes the existing orchestration functions rather than reimplementing
 * them: the `document.published` handler delegates to `publishDocument`
 * (→ `docToPostPlan`), and the `cron` handler delegates to `syncToDocuments`
 * (→ `syncSince`). The live `@atproto/api`-backed client is only constructed
 * lazily, inside a handler's `run`, via `createAtpClient` — so importing this
 * factory (and building a config with it) never pulls the optional peer into
 * the type graph or the bundle.
 */
import {
  defineEventHandler,
  definePlugin,
  definePluginDefinition,
} from '@tanstack/cms-core'
import { createAtpClient } from './client'
import { isPublishEnabled, publishMappingFor } from './config'
import { publishDocument } from './publish/publisher'
import { syncToDocuments } from './pipeline'
import type { CmsPlugin, Doc, EventHandlerDefinition } from '@tanstack/cms-core'
import type { AtpConnectorConfig, AtpSyncMapping } from './types'

/** Default cron schedule for the incremental sync pass (every 15 minutes, UTC). */
export const DEFAULT_SYNC_SCHEDULE = '*/15 * * * *'

/** Options accepted by {@link createAtprotoConnector} beyond the base config. */
export interface AtprotoConnectorConfig extends AtpConnectorConfig {
  /** Plugin name (default `atproto`). */
  name?: string
  /** 5-field UTC cron expression for the sync pass (default every 15 minutes). */
  syncSchedule?: string
}

/**
 * Build the `CmsPlugin` for the AT Protocol connector.
 *
 * Registers:
 * - one `document.published` handler per collection in `config.publish` that is
 *   enabled; each delegates to `publishDocument` for its collection, skipping
 *   inbound (synced) documents to avoid a publish↔sync loop;
 * - one `cron` handler (when `config.sync` has sources) that delegates to
 *   `syncToDocuments` for each source and upserts the mapped documents via the
 *   scoped CMS client, advancing a per-source watermark between passes.
 */
export function createAtprotoConnector(
  config: AtprotoConnectorConfig = {},
): CmsPlugin {
  const eventHandlers: Array<EventHandlerDefinition> = []

  // --- Publish: one handler per enabled collection --------------------------
  for (const collection of Object.keys(config.publish ?? {})) {
    if (!isPublishEnabled(config, collection)) continue
    eventHandlers.push(publishHandler(config, collection))
  }

  // --- Sync: a single cron handler fanning out over all sources -------------
  if (config.sync && config.sync.length) {
    eventHandlers.push(syncHandler(config))
  }

  // No collections or routes, so apps list it in the runtime config's
  // `plugins` only; `cms.definition.ts` doesn't need it.
  return definePlugin({
    definition: definePluginDefinition({ name: config.name ?? 'atproto' }),
    runtime: { eventHandlers },
  })
}

/** A `document.published` handler for one collection. */
function publishHandler(
  config: AtpConnectorConfig,
  collection: string,
): EventHandlerDefinition {
  const mapping = publishMappingFor(config, collection)
  return defineEventHandler({
    id: `atproto:publish:${collection}`,
    on: 'document.published',
    collection,
    // Never re-publish a document we ingested from AT Proto (loop prevention).
    // The `document.published` payload is the full committed document.
    where: (event) => (event.payload as Doc | null)?.source !== 'inbound',
    run: async ({ event }) => {
      if (!mapping) return
      const doc = event.payload as Doc
      // The live client (and thus @atproto/api) is created only here, lazily.
      const client = await createAtpClient(config)
      await publishDocument({ doc, mapping, deps: { client } })
    },
  })
}

/**
 * The scheduled handler. Runs one incremental `syncToDocuments` pass per
 * configured source and upserts each mapped document into the source's
 * collection. The per-source ISO watermark is held in a closure and advanced to
 * the newest `createdAt` returned, so successive passes only fetch new records.
 */
function syncHandler(config: AtprotoConnectorConfig): EventHandlerDefinition {
  const sources = config.sync ?? []
  const watermarks = new Map<string, string>()

  return defineEventHandler({
    id: 'atproto:sync',
    on: 'cron',
    schedule: config.syncSchedule ?? DEFAULT_SYNC_SCHEDULE,
    run: async ({ cms }) => {
      // One client for the whole pass; constructed lazily (optional peer).
      const client = await createAtpClient(config)
      for (const source of sources) {
        const key = sourceKey(source)
        const sinceIso = watermarks.get(key)
        const { documents, cursor } = await syncToDocuments(client, {
          actor: source.actor,
          ...(sinceIso ? { sinceIso } : {}),
          ...(source.limit ? { limit: source.limit } : {}),
        })
        for (const { id, doc } of documents) {
          await cms.createDocument(source.collection, id, doc)
        }
        if (cursor) watermarks.set(key, cursor)
      }
    },
  })
}

/** Stable key for a sync source's watermark. */
function sourceKey(source: AtpSyncMapping): string {
  return `${source.actor}:${source.collection}:${source.recordCollection ?? 'app.bsky.feed.post'}`
}
