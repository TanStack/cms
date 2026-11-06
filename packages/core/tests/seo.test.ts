import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cmsHead,
  cmsJsonLd,
  defineCms,
  redirectsCollection,
  seoField,
} from '../src/index'
import {
  buildRobots,
  buildSitemap,
  closeStore,
  commitDocument,
  deleteDocument,
  resolveRedirect,
  runEventDispatch,
  signWebhook,
  verifyWebhookSignature,
} from '../src/server'
import type { CmsConfig, Collection } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  vi.unstubAllGlobals()
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const post: Collection = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  summaryField: 'excerpt',
  bylineField: 'author',
  dateField: 'publishedDate',
  schemaType: 'BlogPosting',
  path: (_doc, id) => `/post/${id}`,
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
    { name: 'author', label: 'Author', type: 'text' },
    { name: 'publishedDate', label: 'Published', type: 'date' },
    { name: 'cover', label: 'Cover', type: 'image' },
    seoField(),
  ],
}

function setup(extra: Partial<CmsConfig> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-seo-'))
  dirs.push(dataDir)
  defineCms({
    dataDir,
    collections: [post, redirectsCollection()],
    blockTypes: [],
    ...extra,
  })
}

describe('cmsHead', () => {
  it('prefers seo overrides and absolutizes the social image', () => {
    setup()
    const head = cmsHead(
      {
        title: 'Post title',
        excerpt: 'Excerpt',
        cover: '/api/media/a.png',
        published: true,
        seo: { title: 'SEO title', description: 'SEO description' },
      },
      { collection: 'post', canonicalUrl: 'https://example.com/post/a' },
    )
    expect(head.meta).toContainEqual({
      property: 'og:title',
      content: 'SEO title',
    })
    expect(head.meta).toContainEqual({
      name: 'description',
      content: 'SEO description',
    })
    expect(head.meta).toContainEqual({
      property: 'og:image',
      content: 'https://example.com/api/media/a.png',
    })
    expect(head.meta.some((m) => m.name === 'robots')).toBe(false)
    expect(head.scripts).toEqual([])
  })

  it('seo.noindex adds robots noindex', () => {
    setup()
    const head = cmsHead(
      { title: 'x', published: true, seo: { noindex: true } },
      { collection: 'post' },
    )
    expect(head.meta).toContainEqual({
      name: 'robots',
      content: 'noindex, nofollow',
    })
  })

  it('emits escaped JSON-LD', () => {
    setup()
    const head = cmsHead(
      { title: '</script><b>', author: 'Ada', published: true },
      { collection: 'post', jsonLd: true },
    )
    const script = head.scripts[0]
    expect(script?.type).toBe('application/ld+json')
    expect(script?.children).not.toContain('</script>')
    expect(JSON.parse(script?.children ?? '{}')).toMatchObject({
      '@type': 'BlogPosting',
      headline: '</script><b>',
      author: { '@type': 'Person', name: 'Ada' },
    })
  })

  it('reads the description, image, date, and author from the roles only', () => {
    setup()
    const doc = {
      title: 'Post',
      excerpt: 'Excerpt',
      author: 'Ada',
      publishedDate: '2026-01-15',
      cover: '/c.png',
      description: 'Not the summary',
      hero: '/not-the-image.png',
      date: '2020-01-01',
      blocks: [{ _type: 'hero', subheading: 'Sub', image: '/b.png' }],
      published: true,
    }
    expect(cmsJsonLd(doc, { collection: 'post' })).toMatchObject({
      description: 'Excerpt',
      image: '/c.png',
      datePublished: '2026-01-15',
      author: { '@type': 'Person', name: 'Ada' },
    })

    const bare: Collection = {
      name: 'note',
      label: 'Notes',
      titleField: 'title',
      schemaType: 'BlogPosting',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'author', label: 'Author', type: 'text' },
        { name: 'hero', label: 'Hero', type: 'url' },
        { name: 'publishedDate', label: 'Published', type: 'date' },
      ],
    }
    const ld = cmsJsonLd(doc, { collection: bare })
    expect(ld).not.toHaveProperty('description')
    expect(ld).not.toHaveProperty('image')
    expect(ld).not.toHaveProperty('datePublished')
    expect(ld).not.toHaveProperty('author')
    expect(
      cmsHead(doc, { collection: bare }).meta.some(
        (m) => m.name === 'description' || m.property === 'og:image',
      ),
    ).toBe(false)
  })

  it('cmsJsonLd uses WebPage for other collections', () => {
    setup()
    expect(
      cmsJsonLd({ title: 'About' }, { url: 'https://example.com/about' }),
    ).toMatchObject({
      '@type': 'WebPage',
      name: 'About',
      url: 'https://example.com/about',
    })
  })
})

describe('sitemap and robots', () => {
  it('lists published, indexable documents of collections with a path', async () => {
    setup()
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    await commitDocument('post', 'c', {
      title: 'C',
      published: true,
      seo: { noindex: true },
    })
    await commitDocument('post', 'd&e', { title: 'D', published: true })
    await commitDocument('redirect', 'r', { from: '/x', to: '/post/a' })
    const xml = await buildSitemap('https://example.com')
    expect(xml).toContain('<loc>https://example.com/post/a</loc>')
    expect(xml).toContain('<loc>https://example.com/post/d&amp;e</loc>')
    expect(xml).not.toContain('/post/b')
    expect(xml).not.toContain('/post/c')
    expect(xml).not.toContain('/x')
    expect(xml).toMatch(/<lastmod>\d{4}-/)
  })

  it('robots disallows admin paths and links the sitemap', () => {
    setup({ seo: { robots: { disallow: ['/private'] } } })
    const robots = buildRobots('https://example.com')
    expect(robots).toContain('Disallow: /edit/')
    expect(robots).toContain('Disallow: /private')
    expect(robots).toContain('Sitemap: https://example.com/sitemap.xml')
    setup({ seo: { robots: 'User-agent: *\nDisallow: /\n' } })
    expect(buildRobots('https://example.com')).toBe(
      'User-agent: *\nDisallow: /\n',
    )
  })
})

describe('redirects', () => {
  it('resolves exact and trailing-slash paths', async () => {
    setup()
    await commitDocument('redirect', 'r1', { from: '/old', to: '/new' })
    await commitDocument('redirect', 'r2', {
      from: '/temp',
      to: 'https://example.com/elsewhere',
      permanent: false,
    })
    expect(await resolveRedirect('/old')).toEqual({ to: '/new', status: 301 })
    expect(await resolveRedirect('/old/')).toEqual({ to: '/new', status: 301 })
    expect(await resolveRedirect('/temp')).toEqual({
      to: 'https://example.com/elsewhere',
      status: 302,
    })
    expect(await resolveRedirect('/missing')).toBeNull()
  })

  it('rejects duplicate and relative from paths', async () => {
    setup()
    await commitDocument('redirect', 'r1', { from: '/old', to: '/new' })
    await expect(
      commitDocument('redirect', 'r2', { from: '/old', to: '/other' }),
    ).rejects.toThrow()
    await expect(
      commitDocument('redirect', 'r3', { from: 'old', to: '/other' }),
    ).rejects.toThrow(/starting with \//)
  })
})

describe('webhooks', () => {
  function captureFetch(status = 200) {
    const calls: Array<{ url: string; init: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init })
        return new Response(null, { status })
      }),
    )
    return calls
  }

  // Webhooks now ride the durable outbox; drain the dispatcher to deliver
  // whatever was enqueued in the commit transactions. `manual` dispatch keeps
  // delivery deterministic (one drain, no background timer).
  async function deliver() {
    for (let i = 0; i < 10; i++) {
      const r = await runEventDispatch()
      if (r.claimed === 0) break
    }
  }

  it('posts signed publish and delete events', async () => {
    const calls = captureFetch()
    setup({
      events: { dispatch: 'manual' },
      webhooks: [
        {
          url: 'https://hooks.example.com/cms',
          secret: () => 'shh',
          collections: ['post'],
        },
      ],
    })
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'a', { title: 'A2', published: true })
    await commitDocument('redirect', 'r', { from: '/x', to: '/y' })
    await deleteDocument('post', 'a')
    await deliver()

    const events = calls.map(
      (c) => (c.init.headers as Record<string, string>)['x-cms-event'],
    )
    // Updating live content is an update; publish is the transition. The
    // unpublished redirect's create isn't in the default events.
    expect(events).toEqual([
      'document.published',
      'document.updated',
      'document.deleted',
    ])
    const first = calls[0]!
    const headers = first.init.headers as Record<string, string>
    const body = first.init.body as string
    expect(JSON.parse(body)).toMatchObject({
      event: 'document.published',
      collection: 'post',
      id: 'a',
      doc: { title: 'A' },
    })
    expect(JSON.parse(calls[2]!.init.body as string).doc).toBeUndefined()
    expect(headers['x-cms-signature']).toBe(
      await signWebhook('shh', headers['x-cms-timestamp']!, body),
    )
    expect(
      await verifyWebhookSignature({
        secret: 'shh',
        body,
        timestamp: headers['x-cms-timestamp']!,
        signature: headers['x-cms-signature']!,
      }),
    ).toBe(true)
    expect(
      await verifyWebhookSignature({
        secret: 'wrong',
        body,
        timestamp: headers['x-cms-timestamp']!,
        signature: headers['x-cms-signature']!,
      }),
    ).toBe(false)
  })

  it('does not retry 4xx responses', async () => {
    const calls = captureFetch(400)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    setup({
      events: { dispatch: 'manual' },
      webhooks: [{ url: 'https://hooks.example.com/cms' }],
    })
    await commitDocument('post', 'a', { title: 'A', published: true })
    await deliver()
    expect(calls).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('HTTP 400'), {
      event: 'document.published',
      collection: 'post',
      id: 'a',
    })
    warn.mockRestore()
  })

  it('opts into every commit with document.created and document.updated', async () => {
    const calls = captureFetch()
    setup({
      events: { dispatch: 'manual' },
      webhooks: [
        {
          url: 'https://hooks.example.com/cms',
          events: ['document.created', 'document.updated'],
        },
      ],
    })
    await commitDocument('post', 'a', { title: 'A', published: false })
    await deliver()
    expect(calls).toHaveLength(1)
  })
})
