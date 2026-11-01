import { describe, expect, it } from 'vitest'
import { docToPostPlan, markdownToPlain } from '../src/publish/to-post'
import { graphemeLength } from '../src/publish/graphemes'
import type { Doc } from '@tanstack/cms-core'

describe('markdownToPlain', () => {
  it('strips headings, emphasis, links, and code', () => {
    const md =
      '# Title\n\nSome **bold** and _em_ and [a link](https://x.com) and `code`.'
    const out = markdownToPlain(md)
    expect(out).toContain('Title')
    expect(out).toContain('bold')
    expect(out).toContain('a link')
    expect(out).not.toContain('**')
    expect(out).not.toContain('](')
    expect(out).not.toContain('#')
  })
})

describe('docToPostPlan', () => {
  const base: Doc = {
    title: 'Hello World',
    summary: 'A short summary of the post.',
    slug: 'hello-world',
  }

  it('uses an external card when there is a link and no image', () => {
    const plan = docToPostPlan(base, { linkBase: 'https://site.com/blog' })
    expect(plan.texts[0]).toBe('A short summary of the post.')
    expect(plan.external?.uri).toBe('https://site.com/blog/hello-world')
    expect(plan.image).toBeUndefined()
  })

  it('prefers linkField over linkBase+slug', () => {
    const plan = docToPostPlan(
      { ...base, canonical: 'https://site.com/x' },
      { linkField: 'canonical', linkBase: 'https://site.com/blog' },
    )
    expect(plan.link).toBe('https://site.com/x')
  })

  it('attaches an image embed and appends the link to the text', () => {
    const plan = docToPostPlan(
      { ...base, image: { url: '/media/a.png', alt: 'cover' } },
      { linkBase: 'https://site.com', imageField: 'image' },
    )
    expect(plan.image).toEqual({ url: '/media/a.png', alt: 'cover' })
    expect(plan.external).toBeUndefined()
    expect(plan.texts[0]).toContain('https://site.com/hello-world')
  })

  it('accepts a bare string image field', () => {
    const plan = docToPostPlan(
      { ...base, image: '/media/b.jpg' },
      { imageField: 'image' },
    )
    expect(plan.image).toEqual({ url: '/media/b.jpg', alt: '' })
  })

  it('discovers a teaser field when none is configured', () => {
    const plan = docToPostPlan({ title: 'T', excerpt: 'from excerpt' }, {})
    expect(plan.texts[0]).toBe('from excerpt')
  })

  it('threads long content when thread is enabled', () => {
    const long = 'word '.repeat(400)
    const plan = docToPostPlan({ title: 'T', summary: long }, { thread: true })
    expect(plan.texts.length).toBeGreaterThan(1)
    for (const t of plan.texts)
      expect(graphemeLength(t)).toBeLessThanOrEqual(300)
  })

  it('truncates to one post when not threaded', () => {
    const long = 'word '.repeat(400)
    const plan = docToPostPlan(
      { title: 'T', summary: long },
      { linkBase: 'https://s.com', slugField: 'title' },
    )
    expect(plan.texts).toHaveLength(1)
    expect(graphemeLength(plan.texts[0]!)).toBeLessThanOrEqual(300)
  })

  it('skips cleanly with no text, link, or image', () => {
    const plan = docToPostPlan({}, {})
    expect(plan.texts).toEqual([''])
    expect(plan.link).toBeUndefined()
  })
})
