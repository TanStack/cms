import { describe, expect, it } from 'vitest'
import { normalizeRecord, parseEmbeds } from '../src/ingest/normalize'
import { deriveTitle, recordToDocument } from '../src/ingest/to-document'

describe('parseEmbeds', () => {
  it('parses image embeds with blob CIDs and alt text', () => {
    const embeds = parseEmbeds({
      $type: 'app.bsky.embed.images',
      images: [
        {
          image: { ref: { $link: 'cidA' }, mimeType: 'image/png', size: 10 },
          alt: 'a',
        },
      ],
    })
    expect(embeds).toEqual([{ kind: 'image', blobCid: 'cidA', alt: 'a' }])
  })

  it('parses external link cards', () => {
    const embeds = parseEmbeds({
      $type: 'app.bsky.embed.external',
      external: { uri: 'https://x.com', title: 'T', description: 'D' },
    })
    expect(embeds[0]).toMatchObject({
      kind: 'external',
      uri: 'https://x.com',
      title: 'T',
    })
  })

  it('extracts the CID from a hydrated BlobRef/CID instance (no $link)', () => {
    // @atproto/api returns a CID object whose toString() is the CID string.
    const cidInstance = { toString: () => 'bafkreihydrated' }
    const embeds = parseEmbeds({
      $type: 'app.bsky.embed.images',
      images: [
        {
          image: {
            $type: 'blob',
            ref: cidInstance,
            mimeType: 'image/jpeg',
            size: 1,
          },
          alt: 'pic',
        },
      ],
    } as never)
    expect(embeds[0]?.blobCid).toBe('bafkreihydrated')
  })

  it('unwraps recordWithMedia', () => {
    const embeds = parseEmbeds({
      $type: 'app.bsky.embed.recordWithMedia',
      media: {
        $type: 'app.bsky.embed.images',
        images: [{ image: { ref: { $link: 'cidB' } }, alt: '' }],
      },
    })
    expect(embeds[0]?.blobCid).toBe('cidB')
  })

  it('returns [] for missing/invalid embeds', () => {
    expect(parseEmbeds(undefined)).toEqual([])
    expect(parseEmbeds('nope')).toEqual([])
  })
})

describe('normalizeRecord', () => {
  it('extracts text, author, langs, reply, and embeds', () => {
    const ir = normalizeRecord({
      uri: 'at://did:plc:x/app.bsky.feed.post/abc',
      cid: 'cid1',
      authorHandle: 'x.bsky.social',
      value: {
        text: 'hello',
        createdAt: '2026-01-02T00:00:00Z',
        langs: ['en'],
        reply: {
          parent: { uri: 'at://did:plc:x/app.bsky.feed.post/par', cid: 'c' },
        },
        embed: {
          $type: 'app.bsky.embed.images',
          images: [{ image: { ref: { $link: 'cidZ' } }, alt: '' }],
        },
      },
    })
    expect(ir.rkey).toBe('abc')
    expect(ir.authorDid).toBe('did:plc:x')
    expect(ir.text).toBe('hello')
    expect(ir.langs).toEqual(['en'])
    expect(ir.replyParentUri).toBe('at://did:plc:x/app.bsky.feed.post/par')
    expect(ir.embeds[0]?.blobCid).toBe('cidZ')
  })
})

describe('to-document', () => {
  it('derives a short title from the first line', () => {
    expect(deriveTitle('First line\nSecond')).toBe('First line')
    expect(deriveTitle('')).toBe('Untitled post')
  })

  it('maps a record to an inbound document keyed by rkey', () => {
    const ir = normalizeRecord({
      uri: 'at://did:plc:x/app.bsky.feed.post/abc',
      cid: 'cid1',
      value: { text: 'body text', createdAt: '2026-01-02T00:00:00Z' },
    })
    const { id, doc } = recordToDocument(ir)
    expect(id).toBe('abc')
    expect(doc.source).toBe('inbound')
    expect(doc.atUri).toBe(ir.uri)
    expect(doc.text).toBe('body text')
    expect(doc.published).toBe(true)
  })

  it('rewrites embed blob CIDs to rehosted URLs', () => {
    const ir = normalizeRecord({
      uri: 'at://did:plc:x/app.bsky.feed.post/abc',
      cid: 'cid1',
      value: {
        text: 't',
        createdAt: '2026-01-02T00:00:00Z',
        embed: {
          $type: 'app.bsky.embed.images',
          images: [{ image: { ref: { $link: 'cidZ' } }, alt: 'pic' }],
        },
      },
    })
    const { doc } = recordToDocument(ir, new Map([['cidZ', '/api/media/xyz']]))
    const embeds = doc.embeds as Array<Record<string, unknown>>
    expect(embeds[0]?.url).toBe('/api/media/xyz')
  })
})
