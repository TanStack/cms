import { describe, expect, it } from 'vitest'
import {
  blockTypeMap,
  blockTypes,
  collections,
  defineCms,
  emptyBlock,
  emptyDoc,
  getCmsConfig,
  normalizeBlocks,
  scalarSchemaFor,
  schemaFor,
} from '../src/index'

describe('schema and config', () => {
  const testConfig = {
    collections: {
      post: {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' as const },
          { name: 'published', label: 'Published', type: 'boolean' as const },
          { name: 'body', label: 'Body', type: 'blocks' as const },
        ],
      },
    },
    blockTypes: [
      {
        type: 'hero',
        label: 'Hero',
        fields: [
          { name: 'heading', label: 'Heading', type: 'text' as const },
          { name: 'count', label: 'Count', type: 'number' as const },
        ],
      },
    ],
  }

  it('registers and retrieves CMS config via defineCms / getCmsConfig', () => {
    const registered = defineCms(testConfig)
    expect(registered).toEqual(testConfig)
    expect(getCmsConfig()).toEqual(testConfig)
    expect(collections().post?.label).toBe('Posts')
    expect(blockTypes()).toHaveLength(1)
    expect(blockTypeMap().hero?.label).toBe('Hero')
  })

  it('creates empty documents and blocks and validates schemas', () => {
    defineCms(testConfig)
    const postCol = collections().post!
    const doc = emptyDoc(postCol)
    expect(doc).toEqual({
      title: '',
      published: false,
      body: [],
    })

    const heroBlock = emptyBlock('hero')
    expect(heroBlock).toEqual({
      _type: 'hero',
      heading: '',
      count: 0,
    })

    const parsed = schemaFor(postCol).parse({
      title: 'Hello',
      published: true,
      body: [{ _type: 'hero', heading: 'Welcome', count: 1 }],
    })
    expect(parsed.title).toBe('Hello')

    const scalarParsed = scalarSchemaFor(postCol).parse({
      title: 'Scalar',
      published: false,
    })
    expect(scalarParsed.title).toBe('Scalar')

    const normalized = normalizeBlocks([
      { _type: 'hero', heading: 'Hi', count: 2, extra: null },
    ])
    expect(normalized).toEqual([{ _type: 'hero', heading: 'Hi', count: 2 }])
  })
})
