import { describe, expect, it } from 'vitest'
import { parseFrontmatter, parseMarkdownFile } from '../src/storage/frontmatter'

describe('parseFrontmatter', () => {
  it('returns the whole text as body when there is no frontmatter', () => {
    expect(parseFrontmatter('# Just markdown\n\nhi')).toEqual({
      data: {},
      body: '# Just markdown\n\nhi',
    })
  })

  it('parses scalar types: null, booleans, numbers, and plain strings', () => {
    const { data } = parseFrontmatter(
      [
        '---',
        'a:',
        'b: ~',
        'c: null',
        'd: true',
        'e: false',
        'n: 42',
        'f: 3.14',
        's: hello world',
        '---',
        '',
      ].join('\n'),
    )
    expect(data).toEqual({
      a: null,
      b: null,
      c: null,
      d: true,
      e: false,
      n: 42,
      f: 3.14,
      s: 'hello world',
    })
  })

  it('keeps quoted strings verbatim (no number/bool coercion)', () => {
    const { data } = parseFrontmatter(
      ['---', `q: "true"`, `r: '42'`, '---', ''].join('\n'),
    )
    expect(data).toEqual({ q: 'true', r: '42' })
  })

  it('parses inline arrays, including empty and mixed scalars', () => {
    const { data } = parseFrontmatter(
      ['---', 'tags: [a, b, 3, true]', 'empty: []', '---', ''].join('\n'),
    )
    expect(data).toEqual({ tags: ['a', 'b', 3, true], empty: [] })
  })

  it('parses block arrays (- item)', () => {
    const { data } = parseFrontmatter(
      ['---', 'list:', '  - one', '  - two', '  - 3', '---', ''].join('\n'),
    )
    expect(data).toEqual({ list: ['one', 'two', 3] })
  })

  it('parses nested objects', () => {
    const { data } = parseFrontmatter(
      ['---', 'seo:', '  title: Hi', '  index: true', '---', ''].join('\n'),
    )
    expect(data).toEqual({ seo: { title: 'Hi', index: true } })
  })

  it('parses literal (|) and folded (>) block scalars', () => {
    const literal = parseFrontmatter(
      ['---', 'body: |', '  line one', '  line two', '---', ''].join('\n'),
    )
    expect(literal.data.body).toBe('line one\nline two')

    const folded = parseFrontmatter(
      ['---', 'body: >', '  line one', '  line two', '---', ''].join('\n'),
    )
    expect(folded.data.body).toBe('line one line two')
  })

  it('skips comment and blank lines in the frontmatter block', () => {
    const { data } = parseFrontmatter(
      ['---', '# a comment', '', 'title: Kept', '---', ''].join('\n'),
    )
    expect(data).toEqual({ title: 'Kept' })
  })

  it('returns the content after the closing fence as the body', () => {
    const { data, body } = parseFrontmatter(
      ['---', 'title: T', '---', 'The body.', '', 'More.'].join('\n'),
    )
    expect(data).toEqual({ title: 'T' })
    expect(body).toBe('The body.\n\nMore.')
  })
})

describe('parseMarkdownFile', () => {
  it('merges frontmatter with a trimmed body under the default field', () => {
    const doc = parseMarkdownFile(
      'post-1',
      ['---', 'title: Hello', 'published: true', '---', '', '# Body', ''].join(
        '\n',
      ),
    )
    expect(doc).toMatchObject({
      id: 'post-1',
      title: 'Hello',
      published: true,
      body: '# Body',
    })
  })

  it('honours a custom body field name', () => {
    const doc = parseMarkdownFile(
      'p',
      ['---', 'title: T', '---', 'content here'].join('\n'),
      'content',
    )
    expect(doc.id).toBe('p')
    expect(doc.content).toBe('content here')
    // the returned `body` mirrors the resolved body field
    expect(doc.body).toBe('content here')
  })
})
