import { describe, expect, it } from 'vitest'
import { publishDocument, unpublishPost } from '../src/publish/publisher'
import { makeFakeClient, pngBytes } from './helpers'
import type { BskyPostRecord } from '../src/types'

const now = () => '2026-01-01T00:00:00.000Z'

describe('publishDocument', () => {
  it('creates a single post with an external card and a link facet', async () => {
    const client = makeFakeClient()
    const res = await publishDocument({
      doc: {
        title: 'Hi',
        summary: 'A post about https://tanstack.com here',
        slug: 's',
      },
      mapping: { linkBase: 'https://site.com/blog' },
      deps: { client, now },
    })
    expect(res.action).toBe('created')
    expect(client.created).toHaveLength(1)
    const record = client.created[0]!.record as BskyPostRecord
    expect(record.$type).toBe('app.bsky.feed.post')
    expect(record.embed?.$type).toBe('app.bsky.embed.external')
    // The inline URL in the teaser becomes a link facet.
    expect(record.facets?.length).toBeGreaterThanOrEqual(1)
    expect(record.createdAt).toBe(now())
  })

  it('uploads an image blob and attaches an images embed', async () => {
    const client = makeFakeClient()
    const fetchFn = (async () =>
      new Response(pngBytes().buffer as ArrayBuffer, {
        status: 200,
      })) as unknown as typeof fetch
    const res = await publishDocument({
      doc: {
        title: 'Hi',
        summary: 'look',
        image: { url: '/media/a.png', alt: 'cover' },
        slug: 's',
      },
      mapping: { imageField: 'image', linkBase: 'https://site.com' },
      deps: { client, now, fetchFn },
    })
    expect(res.action).toBe('created')
    expect(client.uploaded).toHaveLength(1)
    const record = client.created[0]!.record as BskyPostRecord
    expect(record.embed?.$type).toBe('app.bsky.embed.images')
  })

  it('falls back to no embed when the image download fails', async () => {
    const client = makeFakeClient()
    const fetchFn = (async () =>
      new Response(null, { status: 404 })) as unknown as typeof fetch
    const res = await publishDocument({
      doc: { title: 'Hi', summary: 'look', image: '/media/missing.png' },
      mapping: { imageField: 'image' },
      deps: { client, now, fetchFn },
    })
    expect(res.action).toBe('created')
    expect(client.uploaded).toHaveLength(0)
    const record = client.created[0]!.record as BskyPostRecord
    expect(record.embed).toBeUndefined()
  })

  it('threads long content as replies rooted at the first post', async () => {
    const client = makeFakeClient()
    const long = 'word '.repeat(400)
    const res = await publishDocument({
      doc: { title: 'T', summary: long },
      mapping: { thread: true },
      deps: { client, now },
    })
    expect(res.action).toBe('created')
    expect(client.created.length).toBeGreaterThan(1)
    expect(res.threadUris?.length).toBe(client.created.length - 1)
    const reply = client.created[1]!.record as BskyPostRecord
    expect(reply.reply?.root.uri).toBe(res.uri)
  })

  it('resolves @mentions to DID facets', async () => {
    const client = makeFakeClient({ handles: { 'a.bsky.social': 'did:plc:a' } })
    await publishDocument({
      doc: { title: 'T', summary: 'hey @a.bsky.social' },
      mapping: {},
      deps: { client, now },
    })
    const record = client.created[0]!.record as BskyPostRecord
    const mention = record.facets?.[0]?.features[0]
    expect(mention).toEqual({
      $type: 'app.bsky.richtext.facet#mention',
      did: 'did:plc:a',
    })
  })

  it('skips when there is nothing to post', async () => {
    const client = makeFakeClient()
    const res = await publishDocument({
      doc: {},
      mapping: {},
      deps: { client, now },
    })
    expect(res.action).toBe('skipped')
    expect(client.created).toHaveLength(0)
  })

  it('unpublishes by deleting the record', async () => {
    const client = makeFakeClient()
    const res = await unpublishPost(
      client,
      'at://did:plc:fake/app.bsky.feed.post/rk9',
    )
    expect(res.action).toBe('deleted')
    expect(client.deleted[0]).toEqual({
      collection: 'app.bsky.feed.post',
      rkey: 'rk9',
    })
  })
})
