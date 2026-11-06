// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineBlock, defineCms, defineCollection } from '@tanstack/cms-core'
import { createMarkdownStorage } from '@tanstack/cms-core/storage'
import type { Block } from '@tanstack/cms-core'
import {
  BlockView,
  BlocksView,
  DEFAULT_MOCK_PERSONAS,
  DocsLayout,
  MediaImg,
  SiteShell,
  blocksView,
  buildDocsSidebarTree,
  createCmsAuthStore,
  createMockAuth,
  getCmsAuthContext,
  mediaImg,
  mediaImgAttrs,
  renderMarkdownToHtml,
  setCmsAuthContext,
  useCan,
  useCmsAi,
  useCmsAuth,
  webMcpBadge,
} from '../src/index'
import { tanstackCms } from '../src/vite'

describe('@tanstack/cms-ui-dom', () => {
  beforeEach(() => {
    const customCard = defineBlock({
      type: 'statCard',
      label: 'Stat Card',
      fields: [
        { name: 'metric', label: 'Metric', type: 'text' },
        { name: 'notes', label: 'Notes', type: 'markdown' },
        { name: 'link', label: 'Link', type: 'url' },
        { name: 'photo', label: 'Photo', type: 'image' },
        { name: 'summary', label: 'Summary', type: 'textarea' },
      ],
    })

    defineCms({
      theme: { name: 'Svelte CMS Docs', tagline: 'Svelte 5 View Layer' },
      blockTypes: [customCard],
      collections: [
        defineCollection({
          name: 'post',
          label: 'Post',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
        defineCollection({
          name: 'docs',
          label: 'Docs',
          titleField: 'title',
          storage: createMarkdownStorage({ dir: 'content/docs' }),
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        }),
      ],
    })
  })

  describe('Auth Store & Context', () => {
    it('subscribes reactively and updates permissions when session changes', () => {
      const store = setCmsAuthContext({
        isAuthenticated: false,
        isAdmin: false,
        user: null,
      })

      expect(getCmsAuthContext()).toBe(store)
      const auth = useCmsAuth()
      const canWritePost = useCan('update', 'post')
      const canWriteDocs = useCan('update', 'docs')
      const canUseAgent = useCan('agent.use')
      const ai = useCmsAi()

      const seenWrite: Array<boolean> = []
      const unsub = canWritePost.subscribe((v) => seenWrite.push(v))

      expect(canWritePost.current).toBe(false)
      expect(canUseAgent.current).toBe(false)
      expect(ai.current).toEqual({ text: false, image: false })

      auth.setSession({
        isAuthenticated: true,
        isAdmin: false,
        user: { id: 'u1', name: 'Priya', role: 'author' },
        ai: { text: true, image: false },
      })

      expect(canWritePost.current).toBe(true)
      // Read-only markdown collection always denies writes even for authenticated authors/admins
      expect(canWriteDocs.current).toBe(false)
      expect(canUseAgent.current).toBe(true)
      expect(ai.current).toEqual({ text: true, image: false })
      expect(seenWrite).toEqual([false, true])

      // Subscribers created BEFORE setCmsAuthContext also receive updates
      setCmsAuthContext({
        isAuthenticated: false,
        isAdmin: false,
        user: null,
      })
      expect(canWritePost.current).toBe(false)
      expect(seenWrite).toEqual([false, true, false])

      unsub()
    })

    it('replaces the previous auth-store sync instead of stacking listeners', () => {
      const first = createCmsAuthStore({
        isAuthenticated: true,
        isAdmin: false,
        user: { id: 'a', name: 'A', role: 'author' },
      })
      const second = createCmsAuthStore({
        isAuthenticated: true,
        isAdmin: true,
        user: { id: 'b', name: 'B', role: 'admin' },
      })
      setCmsAuthContext(first)
      setCmsAuthContext(second)
      first.setSession({
        isAuthenticated: false,
        isAdmin: false,
        user: null,
      })
      expect(getCmsAuthContext().getSession().user?.id).toBe('b')
      second.setSession({
        isAuthenticated: true,
        isAdmin: false,
        user: { id: 'c', name: 'C', role: 'editor' },
      })
      expect(getCmsAuthContext().getSession().user?.id).toBe('c')
    })

    it('supports createMockAuth cookie-backed persona switching and production guard', async () => {
      const store = createCmsAuthStore()
      setCmsAuthContext(store)
      const mock = createMockAuth({ defaultRole: 'viewer' })

      expect(mock.personas).toHaveLength(DEFAULT_MOCK_PERSONAS.length)
      const req = {
        headers: new Headers([['cookie', 'cms_mock_role=editor']]),
      } as unknown as Request
      const resolved = await mock.getUser({ request: req })
      expect(
        resolved && 'user' in resolved ? resolved.user?.role : undefined,
      ).toBe('editor')

      const selected = mock.selectPersona('author', store)
      expect(selected.key).toBe('author')
      expect(store.getSession().user?.role).toBe('author')

      const prevEnv = process.env.NODE_ENV
      try {
        process.env.NODE_ENV = 'production'
        // Canonical behavior: warn-not-throw. Construction must not throw.
        expect(() => createMockAuth()).not.toThrow()
        // In production without allowInProduction, getUser returns UNAUTHENTICATED.
        const prodMock = createMockAuth()
        const prodResult = await prodMock.getUser({
          request: new Request('http://localhost'),
        })
        expect(prodResult).toMatchObject({ isAuthenticated: false })
        expect(() => createMockAuth({ allowInProduction: true })).not.toThrow()
      } finally {
        process.env.NODE_ENV = prevEnv
      }
    })

    it('falls back to the default persona for missing, malformed, or unknown cookies', async () => {
      const mock = createMockAuth({ cookieName: 'role', defaultRole: 'viewer' })
      const roleFor = async (cookie: string | null) => {
        const headers = new Headers(cookie ? [['cookie', cookie]] : [])
        const s = await mock.getUser({
          request: { headers } as unknown as Request,
        })
        return s && 'user' in s ? s.user?.role : undefined
      }
      expect(await roleFor('junk; other=1; role=editor')).toBe('editor')
      expect(await roleFor('role=nobody')).toBe('viewer')
      expect(await roleFor('other=1')).toBe('viewer')
      expect(mock.resolvePersona(null).key).toBe('viewer')

      const custom = createMockAuth({
        personas: [DEFAULT_MOCK_PERSONAS[0]!],
        defaultRole: 'admin',
      })
      expect(custom.resolvePersona('admin').key).toBe(
        DEFAULT_MOCK_PERSONAS[0]!.key,
      )
      const empty = createMockAuth({ personas: [] })
      expect(empty.resolvePersona('admin').key).toBe('unauthenticated')
    })
  })

  describe('Blocks & Markdown rendering + blocksView action', () => {
    it('renders GFM markdown safely to HTML', () => {
      const html = renderMarkdownToHtml(
        [
          '# Heading One',
          '',
          'Paragraph with **bold**, *italic*, ~~strike~~, `code`, and [link](https://tanstack.com).',
          '',
          '> A blockquote line',
          '',
          '- Item A',
          '- Item B',
          '',
          '1. First',
          '2. Second',
          '',
          '```ts',
          'const x = 1 < 2',
          '```',
        ].join('\n'),
      )

      expect(html).toContain('<h1>Heading One</h1>')
      expect(html).toContain('<strong>bold</strong>')
      expect(html).toContain('<em>italic</em>')
      expect(html).toContain('<del>strike</del>')
      expect(html).toContain('<code>code</code>')
      expect(html).toContain('<a href="https://tanstack.com">link</a>')
      expect(html).toContain(
        '<blockquote><p>A blockquote line</p></blockquote>',
      )
      expect(html).toContain('<ul><li>Item A</li><li>Item B</li></ul>')
      expect(html).toContain('<ol><li>First</li><li>Second</li></ol>')
      expect(html).toContain(
        '<code class="language-ts">const x = 1 &lt; 2</code>',
      )
    })

    it('renders all built-in and custom schema block types', () => {
      const blocks: Array<Block> = [
        {
          _type: 'hero',
          heading: 'Welcome',
          subheading: 'Fast CMS',
          image: '/api/media/hero.jpg',
        },
        { _type: 'richText', markdown: 'Hello **Svelte**' },
        {
          _type: 'image',
          image: '/api/media/pic.jpg',
          alt: 'Alt text',
          caption: 'A caption',
        },
        {
          _type: 'cta',
          label: 'Get Started',
          href: '/docs',
          variant: 'primary',
        },
        {
          _type: 'callout',
          tone: 'info',
          title: 'Note',
          markdown: 'Read carefully',
        },
        {
          _type: 'code',
          filename: 'app.svelte',
          language: 'svelte',
          code: '<script>let count = $state(0)</script>',
        },
        {
          _type: 'columns',
          left: 'Left **col**',
          right: 'Right *col*',
        },
        {
          _type: 'embed',
          url: 'https://example.com/embed',
          title: 'Demo video',
          caption: 'Watch this',
        },
        {
          _type: 'statCard',
          metric: '99.9%',
          notes: '**Uptime**',
          link: 'https://tanstack.com',
          photo: '/api/media/stat.jpg',
          summary: 'Multi-line summary',
        },
      ]

      const html = BlocksView({ blocks })
      expect(html).toContain('Welcome')
      expect(html).toContain('Hello <strong>Svelte</strong>')
      expect(html).toContain('A caption')
      expect(html).toContain('Get Started')
      expect(html).toContain('src="/api/media/pic.jpg"')
      expect(html).toContain('data-cms-callout="info"')
      expect(html).toContain('Read carefully')
      expect(html).toContain('app.svelte')
      expect(html).toContain('Left <strong>col</strong>')
      expect(html).toContain('https://example.com/embed')
      expect(html).toContain('99.9%')
      expect(html).toContain('<strong>Uptime</strong>')

      const single = BlockView({
        block: {
          _type: 'cta',
          label: 'Secondary',
          href: '#',
          variant: 'secondary',
        },
        blockIndex: 3,
      })
      expect(single).toContain('data-cms-block-index="3"')
      expect(single).toContain('Secondary')
    })

    it('mounts and updates via use:blocksView action and dispatches field selection', () => {
      const container = document.createElement('div')
      const onSelectField = vi.fn()

      const action = blocksView(container, {
        blocks: [{ _type: 'hero', heading: 'Click me', subheading: 'Sub' }],
        onSelectField,
      })

      const heading = container.querySelector('[data-cms-field="heading"]')
      expect(heading?.textContent).toBe('Click me')

      heading?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onSelectField).toHaveBeenCalledWith({
        blockIndex: 0,
        field: 'heading',
      })

      action.update([{ _type: 'richText', markdown: 'Updated content' }])
      expect(container.innerHTML).toContain('Updated content')

      action.destroy()
    })
  })

  describe('Media helpers & use:mediaImg action', () => {
    it('computes responsive srcset for /api/media/ URLs and mounts via action', () => {
      const attrs = mediaImgAttrs({
        src: '/api/media/banner.png',
        alt: 'Banner',
        width: 600,
        priority: true,
      })
      expect(attrs.srcset).toContain(
        '/api/media/banner.png?w=384&format=auto 384w',
      )
      expect(attrs.loading).toBe('eager')
      expect(attrs.fetchpriority).toBe('high')

      const img = document.createElement('img')
      const handle = mediaImg(img, {
        src: '/api/media/banner.png',
        alt: 'Initial',
        width: 400,
      })
      expect(img.alt).toBe('Initial')
      expect(img.getAttribute('srcset')).toContain('384w')

      handle.update({
        src: 'https://cdn.example.com/external.png',
        alt: 'External',
      })
      expect(img.alt).toBe('External')
      expect(img.getAttribute('srcset')).toBeNull()
      handle.destroy()

      const ssrHtml = MediaImg({ src: '/api/media/photo.jpg', alt: 'Photo' })
      expect(ssrHtml).toContain('<img src="/api/media/photo.jpg"')
      expect(ssrHtml).toContain('srcset="')
    })
  })

  describe('Shells & Docs navigation', () => {
    it('builds docs sidebar tree and renders SiteShell and DocsLayout', () => {
      const pages = [
        {
          id: '1',
          title: 'Home',
          slug: '/',
          sidebarLabel: 'Overview',
          sidebarOrder: 0,
          published: true,
        },
        {
          id: '2',
          title: 'Quick Start',
          slug: 'start/quick-start',
          sidebarLabel: 'Quick Start',
          sidebarOrder: 1,
          published: true,
        },
        {
          id: '3',
          title: 'API Config',
          slug: 'reference/config',
          sidebarLabel: 'Config',
          sidebarOrder: 2,
          published: false,
        },
      ]

      const tree = buildDocsSidebarTree(pages)
      expect(tree.map((g) => g.key)).toEqual(['start', 'reference'])
      expect(tree[0]?.label).toBe('Start here')

      const siteHtml = SiteShell({
        active: 'blog',
        bodyHtml: '<article>Hello</article>',
        canReadAdmin: true,
      })
      expect(siteHtml).toContain('Svelte CMS Docs')
      expect(siteHtml).toContain('Admin →')
      expect(siteHtml).toContain('<article>Hello</article>')

      const docsHtml = DocsLayout({
        pages,
        activeSlug: 'start/quick-start',
        bodyHtml: '<h1>Quick Start</h1>',
        canReadAdmin: true,
      })
      expect(docsHtml).toContain('Start here')
      expect(docsHtml).toContain('Quick Start')
      expect(docsHtml).toContain('draft')
      expect(docsHtml).toContain('Edit docs →')
    })

    it('applies SiteShell and DocsLayout options and auth defaults', () => {
      setCmsAuthContext(
        createCmsAuthStore({
          isAuthenticated: false,
          isAdmin: false,
          user: null,
        }),
      )
      const siteHtml = SiteShell({
        brand: 'My <Site>',
        nav: [
          { id: 'blog', label: 'Blog' },
          { id: 'about', label: 'About' },
        ],
        active: 'about',
        maxWidth: 'wide',
        headerSlotHtml: '<button>switch</button>',
      })
      expect(siteHtml).toContain('My &lt;Site&gt;')
      expect(siteHtml).toContain('Svelte 5 View Layer')
      expect(siteHtml).toContain('href="/p/about" style="background')
      expect(siteHtml).toContain('max-width: 76rem')
      expect(siteHtml).toContain('<button>switch</button>')
      expect(siteHtml).not.toContain('Admin →')
      expect(SiteShell()).toContain(
        '<main class="mx-auto px-6 py-10" style="max-width: var(--cms-content-width)"></main>',
      )

      const docsHtml = DocsLayout({
        pages: [
          {
            id: '1',
            title: 'Root',
            slug: '/',
            sidebarLabel: '',
            sidebarOrder: 0,
            published: true,
          },
          {
            id: '2',
            title: 'Loose',
            slug: 'loose',
            sidebarLabel: '',
            sidebarOrder: 1,
            published: true,
          },
        ],
        activeSlug: '/',
        headerSlotHtml: '<span>slot</span>',
      })
      expect(docsHtml).toContain('<span>slot</span>')
      expect(docsHtml).toContain('Svelte 5 View Layer')
      expect(docsHtml).not.toContain('Edit docs →')
      expect(docsHtml).toContain('href="/p/loose"')
      expect(docsHtml).not.toContain('draft')
    })
  })

  describe('WebMCP action & Vite plugin', () => {
    it('hides webMcpBadge when session lacks agent.use permission', () => {
      const store = createCmsAuthStore({
        isAuthenticated: false,
        isAdmin: false,
        user: null,
      })
      const node = document.createElement('div')
      const handle = webMcpBadge(node, { store })
      expect(node.innerHTML).toBe('')
      expect(node.style.display).toBe('none')
      handle.destroy()
    })

    it('returns Vite plugin config for @tanstack/cms-ui-dom', () => {
      const plugin = tanstackCms({ packages: ['custom-pkg'] })
      expect(plugin.name).toBe('tanstack-cms')
      const cfg = plugin.config()
      expect(cfg.optimizeDeps.exclude).toContain('@tanstack/cms-ui-dom')
      expect(cfg.optimizeDeps.exclude).toContain('custom-pkg')
    })
  })
})
