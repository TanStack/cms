import { describe, expect, it } from 'vitest'
import { backfillRepo } from '../src/ingest/backfill'
import { syncSince } from '../src/ingest/live'
import { rehostBlobs } from '../src/media/blob-rehoster'
import {
  backfillToDocuments,
  recordsToDocuments,
  syncToDocuments,
} from '../src/pipeline'
import { normalizeRecord } from '../src/ingest/normalize'
import { feedItem, makeFakeClient, pngBytes } from './helpers'
import type { AtpRawRecord } from '../src/client'

function repoRecords(n: number): Array<AtpRawRecord> {
  return Array.from({ length: n }, (_, i) => ({
    uri: `at://did:plc:fake/app.bsky.feed.post/rk${i}`,
    cid: `cid${i}`,
    value: {
      text: `post ${i}`,
      createdAt: `2026-01-0${(i % 9) + 1}T00:00:00Z`,
    },
  }))
}

describe('backfillRepo', () => {
  it('paginates listRecords in repo mode and resolves the handle', async () => {
    const client = makeFakeClient({
      records: repoRecords(120),
      pageSize: 50,
      handles: { 'me.bsky.social': 'did:plc:fake' },
    })
    const out = await backfillRepo(client, { actor: 'me.bsky.social' })
    expect(out).toHaveLength(120)
    expect(out[0]?.text).toBe('post 0')
  })

  it('honors maxRecords', async () => {
    const client = makeFakeClient({ records: repoRecords(120), pageSize: 50 })
    const out = await backfillRepo(client, {
      actor: 'did:plc:fake',
      maxRecords: 60,
    })
    expect(out).toHaveLength(60)
  })

  it('paginates getAuthorFeed in feed mode', async () => {
    const client = makeFakeClient({
      feed: Array.from({ length: 30 }, (_, i) =>
        feedItem(`f${i}`, {
          text: `f ${i}`,
          createdAt: '2026-01-01T00:00:00Z',
        }),
      ),
      pageSize: 10,
    })
    const out = await backfillRepo(client, {
      actor: 'did:plc:fake',
      mode: 'feed',
    })
    expect(out).toHaveLength(30)
  })
})

describe('syncSince', () => {
  const feed = [
    feedItem('c', { text: 'newest', createdAt: '2026-01-05T00:00:00Z' }),
    feedItem('b', { text: 'mid', createdAt: '2026-01-03T00:00:00Z' }),
    feedItem('a', { text: 'old', createdAt: '2026-01-01T00:00:00Z' }),
  ]

  it('returns only records newer than the watermark, chronologically', async () => {
    const client = makeFakeClient({ feed, pageSize: 10 })
    const res = await syncSince(client, {
      actor: 'did:plc:fake',
      sinceIso: '2026-01-02T00:00:00Z',
    })
    expect(res.records.map((r) => r.text)).toEqual(['mid', 'newest'])
    expect(res.cursor).toBe('2026-01-05T00:00:00Z')
  })

  it('returns everything (and a fresh cursor) with no watermark', async () => {
    const client = makeFakeClient({ feed, pageSize: 10 })
    const res = await syncSince(client, { actor: 'did:plc:fake' })
    expect(res.records).toHaveLength(3)
    expect(res.cursor).toBe('2026-01-05T00:00:00Z')
  })
})

describe('rehostBlobs', () => {
  it('downloads, sniffs, dedups, and uploads blobs', async () => {
    const png = pngBytes()
    const client = makeFakeClient({ blobs: { cidA: png, cidB: png } })
    const records = [
      normalizeRecord({
        uri: 'at://did:plc:fake/app.bsky.feed.post/1',
        cid: 'c1',
        value: {
          text: 't',
          createdAt: '2026-01-01T00:00:00Z',
          embed: {
            $type: 'app.bsky.embed.images',
            images: [
              { image: { ref: { $link: 'cidA' } }, alt: 'a' },
              { image: { ref: { $link: 'cidB' } }, alt: 'b' },
            ],
          },
        },
      }),
    ]
    const uploads: Array<string> = []
    const { urlMap, assets } = await rehostBlobs(records, client, {
      uploadMediaBytes: async (_bytes, opts) => {
        uploads.push(opts.filename ?? '')
        return { id: 'm1', url: '/api/media/m1', mime: 'image/png', ext: 'png' }
      },
    })
    expect(urlMap.get('cidA')).toBe('/api/media/m1')
    expect(urlMap.get('cidB')).toBe('/api/media/m1')
    // Same bytes → uploaded once, second is a dedup hit.
    expect(uploads).toHaveLength(1)
    expect(assets.some((a) => a.deduplicated)).toBe(true)
    expect(assets[0]?.width).toBe(1)
  })

  it('skips blobs when no uploader is provided', async () => {
    const client = makeFakeClient({ blobs: { cidA: pngBytes() } })
    const records = [
      normalizeRecord({
        uri: 'at://did:plc:fake/app.bsky.feed.post/1',
        cid: 'c1',
        value: {
          text: 't',
          createdAt: '2026-01-01T00:00:00Z',
          embed: {
            $type: 'app.bsky.embed.images',
            images: [{ image: { ref: { $link: 'cidA' } }, alt: '' }],
          },
        },
      }),
    ]
    const { urlMap } = await rehostBlobs(records, client)
    expect(urlMap.size).toBe(0)
  })
})

describe('pipeline', () => {
  it('backfillToDocuments maps records to documents', async () => {
    const client = makeFakeClient({ records: repoRecords(3), pageSize: 50 })
    const { documents } = await backfillToDocuments(client, {
      actor: 'did:plc:fake',
    })
    expect(documents).toHaveLength(3)
    expect(documents[0]?.doc.source).toBe('inbound')
  })

  it('syncToDocuments returns documents plus the next cursor', async () => {
    const client = makeFakeClient({
      feed: [feedItem('c', { text: 'x', createdAt: '2026-02-01T00:00:00Z' })],
      pageSize: 10,
    })
    const res = await syncToDocuments(client, { actor: 'did:plc:fake' })
    expect(res.documents).toHaveLength(1)
    expect(res.cursor).toBe('2026-02-01T00:00:00Z')
  })

  it('recordsToDocuments rehosts when an uploader is configured', async () => {
    const client = makeFakeClient({ blobs: { cidA: pngBytes() } })
    const records = [
      normalizeRecord({
        uri: 'at://did:plc:fake/app.bsky.feed.post/1',
        cid: 'c1',
        value: {
          text: 't',
          createdAt: '2026-01-01T00:00:00Z',
          embed: {
            $type: 'app.bsky.embed.images',
            images: [{ image: { ref: { $link: 'cidA' } }, alt: '' }],
          },
        },
      }),
    ]
    const { documents, assets } = await recordsToDocuments(records, client, {
      rehost: {
        uploadMediaBytes: async () => ({
          id: 'm',
          url: '/api/media/m',
          mime: 'image/png',
          ext: 'png',
        }),
      },
    })
    expect(assets).toHaveLength(1)
    const embeds = documents[0]?.doc.embeds as Array<Record<string, unknown>>
    expect(embeds[0]?.url).toBe('/api/media/m')
  })
})
