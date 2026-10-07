import { describe, expect, it } from 'vitest'
import {
  aiBlocksSchema,
  blockTypeMap,
  blockTypes,
  collections,
  defineCms,
  emptyBlock,
  emptyDoc,
  getCmsConfig,
  normalizeBlocks,
  normalizeFieldOptions,
  scalarSchemaFor,
  schemaFor,
} from '../src/index'
import {
  getBlocksField,
  getImageField,
  getSlugField,
  type InferBlock,
  type InferDoc,
} from '../src/schema'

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

  it('supports select, multiselect, relation, date, datetime, and system metadata', () => {
    const richConfig = {
      collections: {
        author: {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
        },
        article: {
          name: 'article',
          label: 'Articles',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' as const },
            {
              name: 'category',
              label: 'Category',
              type: 'select' as const,
              options: [
                { value: 'news', label: 'News' },
                { value: 'tutorial', label: 'Tutorial' },
              ],
            },
            {
              name: 'tags',
              label: 'Tags',
              type: 'multiselect' as const,
              options: ['react', 'sqlite', 'mcp'],
            },
            {
              name: 'authorId',
              label: 'Primary Author',
              type: 'relation' as const,
              collection: 'author',
            },
            {
              name: 'relatedIds',
              label: 'Related Articles',
              type: 'relation' as const,
              collection: 'article',
              many: true,
            },
            {
              name: 'eventDate',
              label: 'Event Date',
              type: 'date' as const,
            },
            {
              name: 'updatedAt',
              label: 'Updated At',
              type: 'datetime' as const,
            },
          ],
        },
      },
      blockTypes: [
        {
          type: 'callout',
          label: 'Callout',
          fields: [
            {
              name: 'tone',
              label: 'Tone',
              type: 'select' as const,
              options: ['note', 'tip', 'warning'],
            },
            { name: 'markdown', label: 'Body', type: 'textarea' as const },
          ],
        },
      ],
    }

    defineCms(richConfig)
    const articleCol = collections().article!
    const defaults = emptyDoc(articleCol)
    expect(defaults).toEqual({
      title: '',
      category: 'news',
      tags: [],
      authorId: '',
      relatedIds: [],
      eventDate: '',
      updatedAt: '',
    })

    expect(normalizeFieldOptions(['a', { value: 'b', label: 'Beta' }])).toEqual(
      [
        { value: 'a', label: 'a' },
        { value: 'b', label: 'Beta' },
      ],
    )

    const validated = schemaFor(articleCol).parse({
      ...defaults,
      title: 'Full Production Schema',
      category: 'tutorial',
      tags: ['react', 'sqlite'],
      authorId: 'tanner',
      relatedIds: ['intro'],
      eventDate: '2026-10-07',
      updatedAt: '2026-10-07T09:00:00Z',
      publishAt: '2026-12-01T00:00:00Z',
      locale: 'es',
      translationOf: 'full-production-schema',
    })
    expect(validated.category).toBe('tutorial')
    expect(validated.tags).toEqual(['react', 'sqlite'])
    expect(validated.authorId).toBe('tanner')
    expect(validated.relatedIds).toEqual(['intro'])
    expect(validated.publishAt).toBe('2026-12-01T00:00:00Z')
    expect(validated.locale).toBe('es')

    const aiSchema = aiBlocksSchema()
    const aiBlocks = aiSchema.parse([
      { _type: 'callout', tone: 'tip', markdown: 'Use SQLite!' },
    ])
    expect(normalizeBlocks(aiBlocks)).toEqual([
      { _type: 'callout', tone: 'tip', markdown: 'Use SQLite!' },
    ])
  })

  it('supports markdown and json field types, defaultValue, required: false, and description', () => {
    const cfg = defineCms({
      collections: {
        guide: {
          name: 'guide',
          label: 'Guides',
          titleField: 'title',
          fields: [
            {
              name: 'title',
              label: 'Title',
              type: 'text',
              description: 'Main heading of the guide',
            },
            {
              name: 'subtitle',
              label: 'Subtitle',
              type: 'text',
              required: false,
              defaultValue: 'Default Subtitle',
            },
            {
              name: 'content',
              label: 'Content',
              type: 'markdown',
              required: false,
            },
            {
              name: 'readingMinutes',
              label: 'Reading Minutes',
              type: 'number',
              defaultValue: 5,
            },
            {
              name: 'featured',
              label: 'Featured',
              type: 'boolean',
              required: false,
            },
            {
              name: 'meta',
              label: 'Metadata',
              type: 'json',
              defaultValue: { version: 1 },
              description: 'Arbitrary JSON payload',
            },
          ],
        },
      },
      blockTypes: [],
    })

    const guideCol = cfg.collections.guide
    const docDefaults = emptyDoc(guideCol)
    expect(docDefaults).toEqual({
      title: '',
      subtitle: 'Default Subtitle',
      content: '',
      readingMinutes: 5,
      featured: false,
      meta: { version: 1 },
    })

    const zodSchema = schemaFor(guideCol)
    expect(zodSchema.shape.title?.description).toBe(
      'Title — Main heading of the guide',
    )
    expect(zodSchema.shape.meta?.description).toBe(
      'Metadata — Arbitrary JSON payload',
    )

    // Omitting optional/defaulted fields should fill defaults via Zod
    const parsedMinimal = zodSchema.parse({
      title: 'Getting Started',
    })
    expect(parsedMinimal).toMatchObject({
      title: 'Getting Started',
      subtitle: 'Default Subtitle',
      content: '',
      readingMinutes: 5,
      featured: false,
      meta: { version: 1 },
    })

    // Passing explicit markdown, json, published, and slug (system metadata)
    const parsedFull = zodSchema.parse({
      title: 'Advanced Guide',
      subtitle: 'Deep Dive',
      content: '# Hello Markdown',
      readingMinutes: 12,
      featured: true,
      meta: { tags: ['cms', 'ai'], nested: { ok: true } },
      published: true,
      slug: 'advanced-guide',
    })
    expect(parsedFull.content).toBe('# Hello Markdown')
    expect(parsedFull.meta).toEqual({
      tags: ['cms', 'ai'],
      nested: { ok: true },
    })
    expect(parsedFull.published).toBe(true)
    expect(parsedFull.slug).toBe('advanced-guide')

    // Type-level check for InferDoc
    const typedDoc: InferDoc<typeof guideCol> = {
      title: 'Typed',
      subtitle: 'Sub',
      content: '**bold**',
      readingMinutes: 3,
      featured: false,
      meta: { ok: true },
      published: true,
      slug: 'typed',
    }
    expect(typedDoc.title).toBe('Typed')
  })

  it('handles field collisions across block types in aiBlocksSchema and normalizeBlocks', () => {
    const cfg = defineCms({
      collections: {},
      blockTypes: [
        {
          type: 'alertBlock',
          label: 'Alert',
          fields: [
            {
              name: 'tone',
              label: 'Alert Tone',
              type: 'select',
              options: ['info', 'success'],
            },
            { name: 'value', label: 'Alert Text', type: 'text' },
          ],
        },
        {
          type: 'badgeBlock',
          label: 'Badge',
          fields: [
            {
              name: 'tone',
              label: 'Badge Tone',
              type: 'select',
              options: ['warning', 'danger'],
            },
            { name: 'value', label: 'Badge Count', type: 'number' },
          ],
        },
      ],
    })

    const aiSchema = aiBlocksSchema()
    // Both select option sets ('info'/'success' and 'warning'/'danger') and both
    // value types (string and number) must be accepted by aiBlocksSchema!
    const parsed = aiSchema.parse([
      { _type: 'alertBlock', tone: 'info', value: 'System operational' },
      { _type: 'badgeBlock', tone: 'danger', value: 42 },
    ])

    const normalized = normalizeBlocks(parsed)
    expect(normalized).toEqual([
      { _type: 'alertBlock', tone: 'info', value: 'System operational' },
      { _type: 'badgeBlock', tone: 'danger', value: 42 },
    ])

    // Cross-block invalid option falls back to the target block's default option
    const coerced = normalizeBlocks([
      { _type: 'badgeBlock', tone: 'info', value: '99' },
    ])
    expect(coerced).toEqual([
      { _type: 'badgeBlock', tone: 'warning', value: 99 },
    ])

    const typedBadge: InferBlock<(typeof cfg.blockTypes)[1]> = {
      _type: 'badgeBlock',
      tone: 'danger',
      value: 7,
    }
    expect(typedBadge.tone).toBe('danger')
  })

  it('resolves getBlocksField, getImageField, and getSlugField with explicit overrides and fallbacks', () => {
    const inferredCol = {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' as const },
        { name: 'slug', label: 'Slug', type: 'text' as const },
        { name: 'cover', label: 'Cover', type: 'image' as const },
        { name: 'contentBlocks', label: 'Blocks', type: 'blocks' as const },
      ],
    }
    expect(getBlocksField(inferredCol)).toBe('contentBlocks')
    expect(getImageField(inferredCol)).toBe('cover')
    expect(getSlugField(inferredCol)).toBe('slug')

    const explicitCol = {
      ...inferredCol,
      blocksField: 'customBlocks',
      imageField: 'customImage',
      slugField: 'customSlug',
    }
    expect(getBlocksField(explicitCol)).toBe('customBlocks')
    expect(getImageField(explicitCol)).toBe('customImage')
    expect(getSlugField(explicitCol)).toBe('customSlug')

    const minimalCol = {
      name: 'tag',
      label: 'Tags',
      titleField: 'name',
      fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
    }
    expect(getBlocksField(minimalCol)).toBeUndefined()
    expect(getImageField(minimalCol)).toBeUndefined()
    expect(getSlugField(minimalCol)).toBeUndefined()
  })
})
