import { describe, expect, it } from 'vitest'
import { summarizeEvacuation } from '../src/summarize'
import type { EvacuateWpResult } from '@tanstack/cms-migrate-wp'

/** A minimal result shaped for what `summarizeEvacuation` reads. */
function fakeResult(): EvacuateWpResult {
  return {
    site: {
      title: 'Summit Home Services',
      description: 'HVAC + plumbing',
      link: 'https://summit.example',
      detectedPlugins: ['contact-form-7', 'wordpress-seo'],
    },
    entitiesCount: 12,
    inferredSchemas: {
      collections: [
        {
          postType: 'post',
          collectionName: 'post',
          label: 'Posts',
          titleField: 'title',
          routePrefix: '/blog',
          fields: [{}, {}, {}],
        },
        {
          postType: 'page',
          collectionName: 'page',
          label: 'Pages',
          titleField: 'title',
          routePrefix: '/',
          fields: [{}],
        },
      ],
    },
    documents: [
      { collection: 'post' },
      { collection: 'post' },
      { collection: 'page' },
    ],
    redirects: [{}, {}],
    rehostedMedia: [{}],
    humanReviewReportMarkdown: '# Review report',
  } as unknown as EvacuateWpResult
}

describe('summarizeEvacuation', () => {
  it('rolls up site, totals, and per-collection document counts', () => {
    const s = summarizeEvacuation(fakeResult())

    expect(s.site).toEqual({
      title: 'Summit Home Services',
      description: 'HVAC + plumbing',
      link: 'https://summit.example',
    })
    expect(s.entities).toBe(12)
    expect(s.documents).toBe(3)
    expect(s.redirects).toBe(2)
    expect(s.media).toBe(1)
    expect(s.detectedPlugins).toEqual(['contact-form-7', 'wordpress-seo'])
    expect(s.reportMarkdown).toBe('# Review report')

    expect(
      s.collections.find((c) => c.collectionName === 'post'),
    ).toMatchObject({
      label: 'Posts',
      postType: 'post',
      fieldCount: 3,
      documentCount: 2,
    })
    expect(
      s.collections.find((c) => c.collectionName === 'page'),
    ).toMatchObject({ fieldCount: 1, documentCount: 1 })
  })

  it('reports zero documents for an inferred collection with none', () => {
    const base = fakeResult()
    const result = { ...base, documents: [] } as EvacuateWpResult
    const s = summarizeEvacuation(result)
    expect(s.documents).toBe(0)
    expect(s.collections.every((c) => c.documentCount === 0)).toBe(true)
  })
})
