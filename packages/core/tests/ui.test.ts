import { describe, expect, it, vi } from 'vitest'
import { defineCms, normalizeSession } from '../src/index'
import {
  buildDocsSidebarTree,
  canWithSession,
  createCmsAuthStore,
  escapeHtml,
  isCmsMediaUrl,
  mediaImgAttrs,
  mediaSrcSet,
  renderBlockToHtml,
  renderBlocksToHtml,
  renderMarkdownToHtml,
  withMediaParams,
} from '../src/lib/ui'
import type { DocPage } from '../src/lib/ui'
import type { Block } from '../src/index'

describe('media helpers', () => {
  it('recognizes CMS media URLs and appends params', () => {
    expect(isCmsMediaUrl('/api/media/a.png')).toBe(true)
    expect(isCmsMediaUrl('https://cdn.test/a.png')).toBe(false)
    expect(withMediaParams('/api/media/a', { w: 640 })).toBe(
      '/api/media/a?w=640',
    )
    expect(withMediaParams('/api/media/a?x=1', { format: 'auto' })).toBe(
      '/api/media/a?x=1&format=auto',
    )
  })

  it('builds a srcset only for CMS media, capped at maxWidth', () => {
    expect(mediaSrcSet('https://cdn.test/a.png')).toBeUndefined()
    expect(mediaSrcSet('/api/media/a', 640)).toBe(
      '/api/media/a?w=384&format=auto 384w, /api/media/a?w=640&format=auto 640w',
    )
  })

  it('computes img attributes for lazy and priority images', () => {
    expect(mediaImgAttrs({ src: 'https://cdn.test/a.png' })).toEqual({
      src: 'https://cdn.test/a.png',
      alt: '',
      loading: 'lazy',
      decoding: 'async',
    })
    const hero = mediaImgAttrs({
      src: '/api/media/a',
      alt: 'Hero',
      className: 'w-full',
      width: 320,
      priority: true,
    })
    expect(hero).toMatchObject({
      alt: 'Hero',
      class: 'w-full',
      sizes: '320px',
      loading: 'eager',
      fetchpriority: 'high',
    })
    expect(hero.srcset).toContain('640w')
    expect(mediaImgAttrs({ src: '/api/media/a' }).sizes).toBe('100vw')
    expect(
      mediaImgAttrs({ src: '/api/media/a', sizes: '50vw', width: 400 }).sizes,
    ).toBe('50vw')
  })
})

describe('buildDocsSidebarTree', () => {
  const page = (slug: string, title: string, order = 0): DocPage => ({
    id: slug,
    title,
    slug,
    sidebarLabel: title,
    sidebarOrder: order,
    published: true,
  })

  it('groups by first segment, orders known groups first, and skips home', () => {
    const tree = buildDocsSidebarTree([
      page('/', 'Home'),
      page('/about', 'About'),
      page('/reference/b', 'Beta'),
      page('/reference/a', 'Alpha'),
      page('/start/intro', 'Intro', 2),
      page('/start/install', 'Install', 1),
      page('/how-to-guides/x', 'X'),
    ])
    expect(tree.map((g) => [g.key, g.label])).toEqual([
      ['start', 'Start here'],
      ['reference', 'Reference'],
      ['', ''],
      ['how-to-guides', 'How To Guides'],
    ])
    expect(tree[0]!.pages.map((p) => p.title)).toEqual(['Install', 'Intro'])
    expect(tree[1]!.pages.map((p) => p.title)).toEqual(['Alpha', 'Beta'])
  })
})

describe('renderMarkdownToHtml', () => {
  it('returns nothing for blank input', () => {
    expect(renderMarkdownToHtml('  \n ')).toBe('')
  })

  it('renders the supported GFM subset', () => {
    const html = renderMarkdownToHtml(
      [
        '# Title',
        '',
        'Some **bold**, *em*, ~~gone~~, `code`, and [a link](/x).',
        '![pic](/api/media/p.png)',
        '',
        '> quoted',
        '> more',
        '',
        '- one',
        '* two',
        '',
        '1. first',
        '2. second',
        '',
        '```ts',
        'const a = 1 < 2',
        '```',
        '```',
        'plain',
        '```',
      ].join('\r\n'),
    )
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>em</em>')
    expect(html).toContain('<del>gone</del>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<a href="/x">a link</a>')
    expect(html).toContain('<img src="/api/media/p.png"')
    expect(html).toContain('alt="pic"')
    expect(html).toContain('srcset=')
    expect(html).toContain('<blockquote><p>quoted more</p></blockquote>')
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>')
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>')
    expect(html).toContain(
      '<pre><code class="language-ts">const a = 1 &lt; 2</code></pre>',
    )
    expect(html).toContain('<pre><code>plain</code></pre>')
  })

  it('neutralizes unsafe markup and links', () => {
    const html = renderMarkdownToHtml(
      '<script>x</script> [bad](javascript:alert(1)) [proto](//evil.test) [ok](https://a.test) [mail](mailto:a@b.test) [anchor](#top)',
    )
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('<a href="#">bad</a>')
    expect(html).toContain('<a href="#">proto</a>')
    expect(html).toContain('<a href="https://a.test">ok</a>')
    expect(html).toContain('<a href="mailto:a@b.test">mail</a>')
    expect(html).toContain('<a href="#top">anchor</a>')
  })

  it('handles an unterminated code fence', () => {
    expect(renderMarkdownToHtml('```\nopen')).toBe(
      '<pre><code>open</code></pre>',
    )
  })
})

describe('escapeHtml', () => {
  it('escapes every HTML-significant character', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    )
  })
})

describe('block rendering', () => {
  it('renders the built-in block types', () => {
    const blocks: Array<Block> = [
      { _type: 'hero', heading: 'Hi', subheading: 'There', image: '/i.png' },
      { _type: 'hero', heading: 'Bare' },
      { _type: 'richText', markdown: '**x**' },
      { _type: 'image', image: '/a.png', alt: 'A', caption: 'Cap' },
      { _type: 'image' },
      { _type: 'cta', label: 'Go', href: '/go', variant: 'secondary' },
      { _type: 'cta', href: 'javascript:x' },
      { _type: 'callout', tone: 'warn', title: 'T', markdown: 'B' },
      { _type: 'callout' },
      { _type: 'code', filename: 'a.ts', language: 'ts', code: '<x>' },
      { _type: 'code', code: 'y' },
      { _type: 'columns', left: 'L', right: 'R' },
      { _type: 'embed', url: 'https://v.test/1', title: 'Vid', caption: 'C' },
      { _type: 'embed' },
    ]
    const html = blocks.map((b, i) => renderBlockToHtml(b, { blockIndex: i }))
    expect(html[0]).toContain(
      '<h2 class="text-3xl font-bold" data-cms-block-index="0" data-cms-field="heading">Hi</h2>',
    )
    expect(html[0]).toContain('There')
    expect(html[1]).not.toContain('<img')
    expect(html[2]).toContain('<strong>x</strong>')
    expect(html[3]).toContain('<img src="/a.png" alt="A"')
    expect(html[3]).toContain('<figcaption')
    expect(html[4]).toContain('(no image)')
    expect(html[5]).toContain('border: 1px solid')
    expect(html[6]).toContain('href="#"')
    expect(html[6]).toContain('>Button</a>')
    expect(html[7]).toContain('data-cms-callout="warn"')
    expect(html[7]).toContain('<p>B</p>')
    expect(html[8]).toContain('data-cms-callout="info"')
    expect(html[9]).toContain('&lt;x&gt;')
    expect(html[9]).toContain('a.ts')
    expect(html[10]).not.toContain('border-b')
    expect(html[11]).toContain('sm:grid-cols-2')
    expect(html[12]).toContain('<iframe src="https://v.test/1" title="Vid"')
    expect(html[13]).toContain('(no embed URL)')
    expect(renderBlockToHtml({ _type: 'richText' })).not.toContain(
      'data-cms-block-index',
    )
    expect(
      renderBlockToHtml(
        { _type: 'richText', markdown: 'hi' },
        { interactive: true },
      ),
    ).toContain('data-cms-block-index="0" data-cms-field="markdown"')
    expect(
      renderBlockToHtml({
        _type: 'quote',
        quote: 'To be',
        attribution: 'Will',
      }),
    ).toContain('data-cms-field="attribution"')
  })

  it('reads one field name per built-in block field', () => {
    const blocks: Array<Block> = [
      { _type: 'hero', headline: 'H', subheadline: 'S' },
      { _type: 'richText', body: 'B' },
      { _type: 'image', src: '/a.png' },
      { _type: 'quote', body: 'Q', author: 'Ada' },
      { _type: 'callout', body: 'C' },
    ]
    const html = blocks.map((b) => renderBlockToHtml(b))
    expect(html[0]).not.toContain('>H<')
    expect(html[0]).not.toContain('>S<')
    expect(html[1]).not.toContain('B')
    expect(html[2]).toContain('(no image)')
    expect(html[3]).not.toContain('Q')
    expect(html[3]).not.toContain('Ada')
    expect(html[4]).not.toContain('<p>C</p>')
  })

  it('renders registered block types field by field, and unknown ones as JSON', () => {
    defineCms({
      collections: [],
      blockTypes: [
        {
          type: 'profile',
          label: 'Profile',
          fields: [
            { name: 'photo', label: 'Photo', type: 'image' },
            { name: 'bio', label: 'Bio', type: 'markdown' },
            { name: 'note', label: 'Note', type: 'textarea' },
            { name: 'site', label: 'Site', type: 'url' },
            { name: 'tags', label: 'Tags', type: 'multiselect' },
            { name: 'meta', label: 'Meta', type: 'json' },
            { name: 'age', label: 'Age', type: 'number' },
            { name: 'empty', label: 'Empty', type: 'text' },
          ],
        },
        { type: 'spacer', label: 'Spacer', fields: [] },
      ],
    })
    const html = renderBlockToHtml(
      {
        _type: 'profile',
        photo: '/api/media/p',
        bio: '*hi*',
        note: 'a\nb',
        site: 'https://me.test',
        tags: ['a', 'b'],
        meta: { k: 1 },
        age: 3,
        empty: '',
      },
      { blockIndex: 2 },
    )
    expect(html).toContain('srcset=')
    expect(html).toContain('data-cms-block-index="2" data-cms-field="photo"')
    expect(html).toContain('<em>hi</em>')
    expect(html).toContain('whitespace-pre-wrap')
    expect(html).toContain('<a href="https://me.test"')
    expect(html).toContain('a, b')
    expect(html).toContain('{&quot;k&quot;:1}')
    expect(html).toContain('Age: </span><span>3')
    expect(html).not.toContain('Empty')

    const sparse = renderBlockToHtml({ _type: 'profile' })
    expect(sparse.startsWith('<section')).toBe(true)
    expect(sparse).not.toContain('<img')

    expect(renderBlockToHtml({ _type: 'spacer' })).toContain('<pre')
    expect(renderBlockToHtml({ _type: 'mystery', x: '<b>' })).toContain(
      '&lt;b&gt;',
    )
  })

  it('renders a block list with a class, or nothing when empty', () => {
    expect(renderBlocksToHtml([])).toBe('')
    expect(renderBlocksToHtml(null as never)).toBe('')
    const html = renderBlocksToHtml(
      [
        { _type: 'richText', markdown: 'a' },
        { _type: 'richText', markdown: 'b' },
      ],
      { className: 'stack' },
    )
    expect(html.startsWith('<div class="stack">')).toBe(true)
    expect(html).toContain('data-cms-block-index="1"')
    expect(renderBlocksToHtml([{ _type: 'richText' }])).toContain(
      'class="space-y-8"',
    )
  })
})

describe('auth store', () => {
  const editor = normalizeSession({ id: 'u1', name: 'Ed', role: 'editor' })

  it('checks permissions and collection actions', () => {
    defineCms({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
          access: { delete: ['admin'] },
        },
      ],
      blockTypes: [],
    })
    expect(canWithSession(editor, 'content.publish')).toBe(true)
    expect(canWithSession(editor, 'settings.manage')).toBe(false)
    expect(canWithSession(editor, 'update', 'post')).toBe(true)
    expect(canWithSession(editor, 'delete', 'post')).toBe(false)
    expect(canWithSession(editor, 'read')).toBe(true)
  })

  it('notifies subscribers and keeps AI flags across updates', () => {
    const store = createCmsAuthStore({
      ...editor,
      ai: { text: true, image: false },
    })
    const seen = vi.fn()
    const off = store.subscribe(seen)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(store.getAi()).toEqual({ text: true, image: false })
    expect(store.can('content.write')).toBe(true)

    store.setSession({ isAuthenticated: false, isAdmin: false, user: null })
    expect(seen).toHaveBeenCalledTimes(2)
    expect(store.getSession().isAuthenticated).toBe(false)
    expect(store.getAi().text).toBe(true)

    off()
    store.setSession(editor)
    expect(seen).toHaveBeenCalledTimes(2)
    expect(createCmsAuthStore().getAi()).toEqual({ text: false, image: false })
  })

  it('subscribe(run) fires immediately (Svelte contract); store.subscribe is change-only', () => {
    const store = createCmsAuthStore(editor)

    // Svelte contract: subscribe(run) calls run synchronously on subscribe.
    const immediate = vi.fn()
    const off = store.subscribe(immediate)
    expect(immediate).toHaveBeenCalledTimes(1)
    expect(immediate).toHaveBeenCalledWith(store.getSession())

    // Selector-based consumers read via the raw store, which fires on change
    // only and reflects the latest state.
    const roles: Array<string | null | undefined> = []
    const sub = store.store.subscribe(() => roles.push(store.store.state.role))
    expect(roles).toHaveLength(0)

    store.setSession(normalizeSession({ id: 'u2', name: 'Ad', role: 'admin' }))
    expect(store.store.state.role).toBe('admin')
    expect(roles).toEqual(['admin'])
    expect(immediate).toHaveBeenCalledTimes(2)

    sub.unsubscribe()
    off()
  })
})
