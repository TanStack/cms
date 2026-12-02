import { describe, expect, it } from 'vitest'
import {
  type Block,
  type ReadStore,
  defaultBlockRenderers,
  escapeHtml,
  getDocument,
  isPublished,
  listDocuments,
  renderBlocks,
  renderMarkdown,
} from '../src/read'

describe('read: html + markdown primitives', () => {
  it('escapes html-significant characters', () => {
    expect(escapeHtml('<a href="x">&y')).toBe(
      '&lt;a href=&quot;x&quot;&gt;&amp;y',
    )
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml(42)).toBe('')
  })

  it('renders tiny markdown (paragraphs, bold, code)', () => {
    expect(renderMarkdown('a\n\nb')).toBe('<p>a</p><p>b</p>')
    expect(renderMarkdown('**bold** and `x`')).toBe(
      '<p><strong>bold</strong> and <code>x</code></p>',
    )
    expect(renderMarkdown('')).toBe('')
    // escapes before formatting
    expect(renderMarkdown('<script>')).toBe('<p>&lt;script&gt;</p>')
  })
})

describe('read: block rendering', () => {
  it('renders the built-in block palette', () => {
    const blocks: Array<Block> = [
      { _type: 'hero', heading: 'Hi', subheading: 'Sub' },
      { _type: 'richText', markdown: 'Para' },
      { _type: 'quote', text: 'Q', attribution: 'A' },
      { _type: 'code', code: 'const x = 1' },
    ]
    const html = renderBlocks(blocks)
    expect(html).toContain('<section class="cms-hero"><h1>Hi</h1>')
    expect(html).toContain('<p class="cms-lede">Sub</p>')
    expect(html).toContain('<p>Para</p>')
    expect(html).toContain('<blockquote><p>Q</p><cite>A</cite></blockquote>')
    expect(html).toContain('<pre><code>const x = 1</code></pre>')
  })

  it('skips unknown block types and ignores non-arrays', () => {
    expect(
      renderBlocks([{ _type: 'nope' }, { _type: 'code', code: 'ok' }]),
    ).toBe('<pre><code>ok</code></pre>')
    expect(renderBlocks(undefined)).toBe('')
    expect(renderBlocks('not an array')).toBe('')
  })

  it('allows overriding and extending renderers', () => {
    const html = renderBlocks(
      [
        { _type: 'hero', heading: 'X' },
        { _type: 'custom', label: 'C' },
      ],
      {
        hero: (b, c) => `<h2>${c.escapeHtml(b.heading)}</h2>`,
        custom: (b, c) => `<div>${c.escapeHtml(b.label)}</div>`,
      },
    )
    expect(html).toBe('<h2>X</h2><div>C</div>')
  })

  it('exposes the default renderer map', () => {
    expect(Object.keys(defaultBlockRenderers).sort()).toEqual(
      ['callout', 'code', 'cta', 'hero', 'image', 'quote', 'richText'].sort(),
    )
  })
})

describe('read: published queries over a ReadStore', () => {
  const store: ReadStore = {
    async getDocument(collection, id) {
      const docs: Record<string, Record<string, unknown>> = {
        'post/live': { title: 'Live', published: true },
        'post/draft': { title: 'Draft', published: false },
        'page/home': { title: 'Home' }, // no published field => treated as published
      }
      const doc = docs[`${collection}/${id}`]
      return doc ? { id, collection, doc } : null
    },
    async queryDocuments({ collections, limit = 100 }) {
      const all = [
        {
          id: 'live',
          collection: collections[0],
          doc: { title: 'Live', published: true },
        },
        {
          id: 'draft',
          collection: collections[0],
          doc: { title: 'Draft', published: false },
        },
      ]
      return { items: all.slice(0, limit), total: all.length }
    },
  }

  it('isPublished treats missing field as published, false as not', () => {
    expect(isPublished({ published: true })).toBe(true)
    expect(isPublished({})).toBe(true)
    expect(isPublished({ published: false })).toBe(false)
    expect(isPublished(null)).toBe(false)
  })

  it('getDocument gates drafts only when publishedOnly', async () => {
    expect(
      await getDocument(store, 'post', 'live', { publishedOnly: true }),
    ).toMatchObject({
      title: 'Live',
    })
    expect(
      await getDocument(store, 'post', 'draft', { publishedOnly: true }),
    ).toBeNull()
    expect(await getDocument(store, 'post', 'draft')).toMatchObject({
      title: 'Draft',
    })
    expect(await getDocument(store, 'post', 'missing')).toBeNull()
  })

  it('listDocuments filters drafts by default', async () => {
    const published = await listDocuments(store, 'post')
    expect(published.map((r) => r.id)).toEqual(['live'])
    const all = await listDocuments(store, 'post', { publishedOnly: false })
    expect(all.map((r) => r.id)).toEqual(['live', 'draft'])
  })
})
