/**
 * The AT Protocol client boundary.
 *
 * Everything the rest of the package needs from a PDS is expressed by the
 * `AtpClient` interface. `createAtpClient` is the one place that touches the
 * official `@atproto/api` SDK — it is imported dynamically and adapted to
 * `AtpClient`, so the pure logic elsewhere compiles and unit-tests without the
 * SDK present, and tests inject a fake client instead of mocking the network.
 */
import type { AtpConnectorConfig, AtpStrongRef, BlobRef } from './types'
import type { JsonValue } from '@tanstack/cms-core'

export const DEFAULT_SERVICE = 'https://bsky.social'
export const DEFAULT_POST_COLLECTION = 'app.bsky.feed.post'

/** One record as returned by `listRecords`. */
export interface AtpRawRecord {
  uri: string
  cid: string
  value: JsonValue
}

/** One feed item as returned by `getAuthorFeed` (the `post` view). */
export interface AtpRawFeedItem {
  uri: string
  cid: string
  authorDid: string
  authorHandle?: string
  record: JsonValue
}

/** The capabilities the connector needs from a PDS/AppView. */
export interface AtpClient {
  /** DID of the authenticated repo (empty for anonymous read-only clients). */
  readonly did: string
  readonly handle?: string
  readonly createRecord: (input: {
    collection: string
    record: JsonValue
    rkey?: string
  }) => Promise<AtpStrongRef>
  readonly putRecord: (input: {
    collection: string
    rkey: string
    record: JsonValue
  }) => Promise<AtpStrongRef>
  readonly deleteRecord: (input: {
    collection: string
    rkey: string
  }) => Promise<void>
  readonly listRecords: (input: {
    repo: string
    collection: string
    cursor?: string
    limit?: number
  }) => Promise<{ records: Array<AtpRawRecord>; cursor?: string }>
  readonly getAuthorFeed: (input: {
    actor: string
    cursor?: string
    limit?: number
  }) => Promise<{ feed: Array<AtpRawFeedItem>; cursor?: string }>
  readonly uploadBlob: (bytes: Uint8Array, mimeType: string) => Promise<BlobRef>
  readonly downloadBlob: (did: string, cid: string) => Promise<Uint8Array>
  /** Resolve a handle to a DID. */
  readonly resolveHandle: (handle: string) => Promise<string>
}

/** Resolve credentials from config, falling back to environment variables. */
export function resolveCredentials(config: AtpConnectorConfig): {
  service: string
  identifier?: string
  appPassword?: string
} {
  return {
    service: config.service ?? process.env.ATP_SERVICE ?? DEFAULT_SERVICE,
    identifier: config.identifier ?? process.env.ATP_IDENTIFIER,
    appPassword: config.appPassword ?? process.env.ATP_APP_PASSWORD,
  }
}

/**
 * Create a live client backed by `@atproto/api`. When `identifier` +
 * `appPassword` are present it logs in (read/write); otherwise it returns an
 * anonymous read-only client (backfill of public data still works).
 */
export async function createAtpClient(
  config: AtpConnectorConfig = {},
): Promise<AtpClient> {
  const { service, identifier, appPassword } = resolveCredentials(config)

  // Dynamic import keeps the SDK out of the type graph of the pure modules.
  // oxlint-disable-next-line typescript/no-explicit-any -- SDK boundary: @atproto/api is adapted to the typed AtpClient below.
  const mod: any = await import('@atproto/api')
  const AgentCtor = mod.AtpAgent ?? mod.BskyAgent
  if (!AgentCtor) {
    throw new Error(
      '@atproto/api does not export AtpAgent — install a supported version (>=0.13).',
    )
  }
  // oxlint-disable-next-line typescript/no-explicit-any -- SDK boundary: @atproto/api agent is untyped here.
  const agent: any = new AgentCtor({ service })

  if (identifier && appPassword) {
    await agent.login({ identifier, password: appPassword })
  }
  const did: string = agent.session?.did ?? ''
  const handle: string | undefined = agent.session?.handle

  const client: AtpClient = {
    did,
    handle,
    async createRecord({ collection, record, rkey }) {
      const res = await agent.com.atproto.repo.createRecord({
        repo: did,
        collection,
        record,
        ...(rkey ? { rkey } : {}),
      })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    async putRecord({ collection, rkey, record }) {
      const res = await agent.com.atproto.repo.putRecord({
        repo: did,
        collection,
        rkey,
        record,
      })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    async deleteRecord({ collection, rkey }) {
      await agent.com.atproto.repo.deleteRecord({ repo: did, collection, rkey })
    },
    async listRecords({ repo, collection, cursor, limit }) {
      const res = await agent.com.atproto.repo.listRecords({
        repo,
        collection,
        ...(cursor ? { cursor } : {}),
        ...(limit ? { limit } : {}),
      })
      return {
        records: (res.data.records ?? []).map(
          // oxlint-disable-next-line typescript/no-explicit-any -- SDK response row.
          (r: any): AtpRawRecord => ({
            uri: r.uri,
            cid: r.cid,
            value: r.value,
          }),
        ),
        cursor: res.data.cursor,
      }
    },
    async getAuthorFeed({ actor, cursor, limit }) {
      const res = await agent.app.bsky.feed.getAuthorFeed({
        actor,
        ...(cursor ? { cursor } : {}),
        ...(limit ? { limit } : {}),
      })
      return {
        feed: (res.data.feed ?? []).map(
          // oxlint-disable-next-line typescript/no-explicit-any -- SDK feed item.
          (item: any): AtpRawFeedItem => ({
            uri: item.post.uri,
            cid: item.post.cid,
            authorDid: item.post.author?.did ?? '',
            authorHandle: item.post.author?.handle,
            record: item.post.record,
          }),
        ),
        cursor: res.data.cursor,
      }
    },
    async uploadBlob(bytes, mimeType) {
      const res = await agent.com.atproto.repo.uploadBlob(bytes, {
        encoding: mimeType,
      })
      return res.data.blob as BlobRef
    },
    async downloadBlob(blobDid, cid) {
      const res = await agent.com.atproto.sync.getBlob({ did: blobDid, cid })
      return new Uint8Array(res.data)
    },
    async resolveHandle(h) {
      const res = await agent.com.atproto.identity.resolveHandle({ handle: h })
      return res.data.did
    },
  }
  return client
}

/** Parse an `at://did/collection/rkey` URI into its parts. */
export function parseAtUri(uri: string): {
  did: string
  collection: string
  rkey: string
} {
  const m = /^at:\/\/([^/]+)\/([^/]+)\/(.+)$/.exec(uri)
  if (!m || !m[1] || !m[2] || !m[3]) {
    throw new Error(`Not an at:// URI: ${uri}`)
  }
  return { did: m[1], collection: m[2], rkey: m[3] }
}
