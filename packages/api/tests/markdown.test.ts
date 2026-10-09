import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  loadMarkdownDir,
  parseFrontmatter,
  parseMarkdownFile,
} from '../src/markdown'

describe('parseFrontmatter', () => {
  it('parses scalars, quoted strings, and inline arrays', () => {
    const { data, body } = parseFrontmatter(
      [
        '---',
        'title: "Hello: world"',
        'count: 3',
        'published: true',
        'draft: false',
        'empty:',
        'tags: [intro, 2, true]',
        '# a comment',
        '---',
        'Body',
      ].join('\n'),
    )
    expect(data).toEqual({
      title: 'Hello: world',
      count: 3,
      published: true,
      draft: false,
      empty: null,
      tags: ['intro', 2, true],
    })
    expect(body).toBe('Body')
  })

  it('treats a file without frontmatter as all body', () => {
    expect(parseFrontmatter('# Just text')).toEqual({
      data: {},
      body: '# Just text',
    })
  })
})

describe('parseMarkdownFile', () => {
  it('uses the id and trims the body', () => {
    expect(parseMarkdownFile('a', '---\ntitle: A\n---\n\n  Hi  \n')).toEqual({
      id: 'a',
      title: 'A',
      body: 'Hi',
    })
  })
})

describe('loadMarkdownDir', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-md-'))
    writeFileSync(join(dir, 'one.md'), '---\ntitle: One\n---\nFirst')
    writeFileSync(join(dir, 'notes.txt'), 'ignored')
    mkdirSync(join(dir, 'guides'))
    writeFileSync(join(dir, 'guides', 'two.md'), '---\ntitle: Two\n---\n')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('loads top-level .md files keyed by file name', () => {
    expect(loadMarkdownDir(dir)).toEqual({
      one: { id: 'one', title: 'One', body: 'First' },
    })
  })

  it('recurses with path ids when asked', () => {
    expect(
      Object.keys(loadMarkdownDir(dir, { recursive: true })).sort(),
    ).toEqual(['guides/two', 'one'])
  })

  it('returns an empty map for a missing directory', () => {
    expect(loadMarkdownDir(join(dir, 'nope'))).toEqual({})
  })

  it('validates with a schema and names the bad file', () => {
    const schema = z.object({ title: z.string(), date: z.string() })
    expect(() => loadMarkdownDir(dir, { schema })).toThrow(/one\.md/)
  })
})
