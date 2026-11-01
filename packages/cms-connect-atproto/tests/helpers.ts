import type { AtpClient, AtpRawFeedItem, AtpRawRecord } from '../src/client'
import type { BlobRef } from '../src/types'

export interface FakeClientState {
  did?: string
  handle?: string
  /** Records keyed by collection for listRecords, paged by `pageSize`. */
  records?: Array<AtpRawRecord>
  feed?: Array<AtpRawFeedItem>
  pageSize?: number
  handles?: Record<string, string>
  blobs?: Record<string, Uint8Array>
}

export interface FakeClient extends AtpClient {
  created: Array<{ collection: string; record: unknown; uri: string }>
  deleted: Array<{ collection: string; rkey: string }>
  uploaded: Array<{ mimeType: string; size: number }>
}

/** An in-memory `AtpClient` for tests — no SDK, no network. */
export function makeFakeClient(state: FakeClientState = {}): FakeClient {
  const did = state.did ?? 'did:plc:fake'
  const pageSize = state.pageSize ?? 50
  const allRecords = state.records ?? []
  const allFeed = state.feed ?? []
  let counter = 0

  const created: FakeClient['created'] = []
  const deleted: FakeClient['deleted'] = []
  const uploaded: FakeClient['uploaded'] = []

  function page<T>(
    items: Array<T>,
    cursor?: string,
  ): { slice: Array<T>; cursor?: string } {
    const start = cursor ? Number(cursor) : 0
    const slice = items.slice(start, start + pageSize)
    const next = start + pageSize
    return { slice, ...(next < items.length ? { cursor: String(next) } : {}) }
  }

  return {
    did,
    handle: state.handle,
    created,
    deleted,
    uploaded,
    async createRecord({ collection, record }) {
      const rkey = `rk${++counter}`
      const uri = `at://${did}/${collection}/${rkey}`
      created.push({ collection, record, uri })
      return { uri, cid: `cid${counter}` }
    },
    async putRecord({ collection, rkey }) {
      return {
        uri: `at://${did}/${collection}/${rkey}`,
        cid: `cid${++counter}`,
      }
    },
    async deleteRecord({ collection, rkey }) {
      deleted.push({ collection, rkey })
    },
    async listRecords({ cursor }) {
      const { slice, cursor: next } = page(allRecords, cursor)
      return { records: slice, ...(next ? { cursor: next } : {}) }
    },
    async getAuthorFeed({ cursor }) {
      const { slice, cursor: next } = page(allFeed, cursor)
      return { feed: slice, ...(next ? { cursor: next } : {}) }
    },
    async uploadBlob(bytes, mimeType) {
      uploaded.push({ mimeType, size: bytes.byteLength })
      const blob: BlobRef = {
        $type: 'blob',
        ref: { $link: `blob${++counter}` },
        mimeType,
        size: bytes.byteLength,
      }
      return blob
    },
    async downloadBlob(_did, cid) {
      const bytes = state.blobs?.[cid]
      if (!bytes) throw new Error(`no blob ${cid}`)
      return bytes
    },
    async resolveHandle(handle) {
      const resolved = state.handles?.[handle]
      if (!resolved) throw new Error(`unknown handle ${handle}`)
      return resolved
    },
  }
}

/** A 1x1 PNG (valid magic bytes + IHDR dimensions). */
export function pngBytes(): Uint8Array {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  // IHDR width/height at byte 16/20 = 1x1
  bytes[16] = 0
  bytes[17] = 0
  bytes[18] = 0
  bytes[19] = 1
  bytes[20] = 0
  bytes[21] = 0
  bytes[22] = 0
  bytes[23] = 1
  return bytes
}

/** Build a raw feed item for an `app.bsky.feed.post`. */
export function feedItem(
  rkey: string,
  value: Record<string, unknown>,
  opts: { did?: string; handle?: string } = {},
): AtpRawFeedItem {
  const did = opts.did ?? 'did:plc:fake'
  return {
    uri: `at://${did}/app.bsky.feed.post/${rkey}`,
    cid: `cid-${rkey}`,
    authorDid: did,
    ...(opts.handle ? { authorHandle: opts.handle } : {}),
    record: value as never,
  }
}
