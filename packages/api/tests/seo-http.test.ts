import { afterEach, describe, expect, it } from 'vitest'
import { redirectsCollection } from '@tanstack/cms-core'
import { commitDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler, handleRedirect } from '../src/http'
import { cleanup, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

function setup(extra = {}) {
  setupCms({
    collections: {
      post: {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        path: (_doc, id) => `/post/${id}`,
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
      redirect: redirectsCollection(),
    },
    ...extra,
  })
}

describe('SEO routes', () => {
  it('serves sitemap.xml from the request origin', async () => {
    setup()
    await commitDocument('post', 'a', { title: 'A', published: true })
    const res = await handler(new Request('https://site.test/sitemap.xml'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/xml')
    expect(await res.text()).toContain('<loc>https://site.test/post/a</loc>')
  })

  it('uses seo.siteUrl and can disable the sitemap', async () => {
    setup({ seo: { siteUrl: 'https://example.com/' } })
    const robots = await handler(new Request('http://internal/robots.txt'))
    expect(await robots.text()).toContain(
      'Sitemap: https://example.com/sitemap.xml',
    )
    setup({ seo: { sitemap: false } })
    expect(
      (await handler(new Request('http://internal/sitemap.xml'))).status,
    ).toBe(404)
  })

  it('handleRedirect answers GETs for known paths only', async () => {
    setup()
    await commitDocument('redirect', 'r', { from: '/old', to: '/new' })
    const res = await handleRedirect(new Request('https://site.test/old?q=1'))
    expect(res?.status).toBe(301)
    expect(res?.headers.get('location')).toBe('https://site.test/new?q=1')
    expect(
      await handleRedirect(
        new Request('https://site.test/old', { method: 'POST' }),
      ),
    ).toBeNull()
    expect(
      await handleRedirect(new Request('https://site.test/other')),
    ).toBeNull()
  })
})
