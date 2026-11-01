import { describe, expect, it } from 'vitest'
import {
  byteLength,
  detectFacets,
  detectMentionSpans,
} from '../src/publish/facets'

describe('facets', () => {
  it('detects a link facet with byte offsets', () => {
    const text = 'see https://tanstack.com/cms now'
    const [facet] = detectFacets(text)
    expect(facet?.features[0]).toEqual({
      $type: 'app.bsky.richtext.facet#link',
      uri: 'https://tanstack.com/cms',
    })
    expect(facet?.index.byteStart).toBe(4)
    expect(facet?.index.byteEnd).toBe(4 + 'https://tanstack.com/cms'.length)
  })

  it('strips trailing sentence punctuation from a link', () => {
    const [facet] = detectFacets('read https://example.com/a.')
    const feature = facet?.features[0]
    expect(feature && 'uri' in feature ? feature.uri : '').toBe(
      'https://example.com/a',
    )
  })

  it('computes byte offsets past multi-byte characters', () => {
    const text = '🚀 #launch'
    const [facet] = detectFacets(text)
    // The rocket is 4 UTF-8 bytes + a space = 5 bytes before '#'.
    expect(facet?.index.byteStart).toBe(byteLength('🚀 '))
    expect(facet?.features[0]).toEqual({
      $type: 'app.bsky.richtext.facet#tag',
      tag: 'launch',
    })
  })

  it('detects hashtags only at word starts', () => {
    const facets = detectFacets('a#notag but #yes')
    expect(facets).toHaveLength(1)
    const feature = facets[0]?.features[0]
    expect(feature && 'tag' in feature ? feature.tag : '').toBe('yes')
  })

  it('returns facets sorted by start offset', () => {
    const facets = detectFacets('#one https://b.com #two')
    const starts = facets.map((f) => f.index.byteStart)
    expect(starts).toEqual([...starts].sort((a, b) => a - b))
    expect(facets).toHaveLength(3)
  })

  it('locates mention spans for later resolution', () => {
    const spans = detectMentionSpans(
      'hi @alice.bsky.social and @bob.example.com',
    )
    expect(spans.map((s) => s.handle)).toEqual([
      'alice.bsky.social',
      'bob.example.com',
    ])
    expect(spans[0]?.byteStart).toBe(3)
  })
})
