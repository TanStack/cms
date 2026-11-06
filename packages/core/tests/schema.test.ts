import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  DEFAULT_TOKENS,
  aiBlocksSchema,
  blockTypeMap,
  blockTypes,
  blocksSchema,
  cmsHead,
  collections,
  contentLocales,
  defineBlock,
  defineCms,
  defineCollection,
  emptyBlock,
  emptyDoc,
  fillDerivedFields,
  getBlocksField,
  getCmsConfig,
  getImageField,
  getSlugField,
  getSummaryField,
  getBylineField,
  getBodyField,
  getCollectionRoles,
  getDateField,
  isArticleSchemaType,
  getTheme,
  normalizeBlocks,
  normalizeFieldOptions,
  scalarSchemaFor,
  schemaFor,
  themeCss,
} from '../src/index'
import type { InferBlock, InferDoc } from '../src/schema'

describe('schema and config', () => {
  const testConfig = {
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' as const },
          { name: 'published', label: 'Published', type: 'boolean' as const },
          { name: 'body', label: 'Body', type: 'blocks' as const },
        ],
      },
    ],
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
    // defineCms injects the built-in `asset` collection, so the registered
    // config is a superset of the input: the app collections survive verbatim
    // and the system `asset` collection is added.
    expect(registered).toBe(getCmsConfig())
    expect(registered.collections.post).toEqual(testConfig.collections[0])
    expect(getCmsConfig().collections.asset?.system).toBe(true)
    expect(registered.blockTypes).toEqual(testConfig.blockTypes)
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
      collections: [
        {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [{ name: 'name', label: 'Name', type: 'text' as const }],
        },
        {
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
      ],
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
      collections: [
        {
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
      ],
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
      collections: [],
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

  it('resolves summary, byline, body, and date fields by role', () => {
    const article = {
      name: 'article',
      label: 'Articles',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' as const },
        { name: 'author', label: 'Author', type: 'text' as const },
        {
          name: 'description',
          label: 'Description',
          type: 'markdown' as const,
        },
        { name: 'content', label: 'Content', type: 'richtext' as const },
        { name: 'notes', label: 'Notes', type: 'markdown' as const },
      ],
    }
    // no name-based guesses: summary and byline must be declared
    expect(getSummaryField(article)).toBeUndefined()
    expect(getBylineField(article)).toBeUndefined()
    expect(getDateField(article)).toBeUndefined()
    // body: the first markdown or richtext field
    expect(getBodyField(article)).toBe('description')

    const declared = {
      ...article,
      summaryField: 'description',
      bylineField: 'author',
      dateField: 'published',
    }
    expect(getSummaryField(declared)).toBe('description')
    expect(getBylineField(declared)).toBe('author')
    expect(getDateField(declared)).toBe('published')
    // the summary is never also the body
    expect(getBodyField(declared)).toBe('content')
    expect(getBodyField({ ...declared, bodyField: 'notes' })).toBe('notes')
    expect(getCollectionRoles(declared)).toEqual({
      title: 'title',
      slug: undefined,
      blocks: undefined,
      image: undefined,
      summary: 'description',
      byline: 'author',
      body: 'content',
      date: 'published',
    })
    expect(isArticleSchemaType('BlogPosting')).toBe(true)
    expect(isArticleSchemaType('NewsArticle')).toBe(true)
    expect(isArticleSchemaType('WebPage')).toBe(false)
    expect(isArticleSchemaType(undefined)).toBe(false)
  })

  it('supports defineCollection, defineBlock, empty blockTypes, themeCss, and cmsHead', () => {
    const heroBlock = defineBlock({
      type: 'hero',
      label: 'Hero',
      fields: [
        { name: 'heading', label: 'Heading', type: 'text' },
        { name: 'subheading', label: 'Subheading', type: 'text' },
        { name: 'image', label: 'Image', type: 'image' },
      ],
    })
    const postCol = defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'headline',
      imageField: 'coverImage',
      summaryField: 'excerpt',
      schemaType: 'BlogPosting',
      fields: [
        { name: 'headline', label: 'Headline', type: 'text' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'coverImage', label: 'Cover Image', type: 'image' },
        {
          name: 'status',
          label: 'Status',
          type: 'select',
          options: ['draft', 'review', 'live'],
        },
      ],
    })

    // Empty blockTypes should not throw in blocksSchema() or aiBlocksSchema()
    defineCms({
      collections: [postCol],
      blockTypes: [],
      theme: {
        name: 'Acme Docs',
        tagline: 'Fast docs',
        variant: 'docs',
        tokens: { accent: '#ff0055' },
      },
    })
    expect(blocksSchema().parse([{ _type: 'anything', foo: 'bar' }])).toEqual([
      { _type: 'anything', foo: 'bar' },
    ])
    expect(aiBlocksSchema().parse([{ _type: 'anything' }])).toEqual([
      { _type: 'anything' },
    ])

    // Theme helpers
    const resolvedTheme = getTheme()
    expect(resolvedTheme.name).toBe('Acme Docs')
    expect(resolvedTheme.tokens.accent).toBe('#ff0055')
    expect(resolvedTheme.tokens.bg).toBe(DEFAULT_TOKENS.bg)
    expect(themeCss()).toContain('--cms-accent:#ff0055;')
    expect(themeCss(resolvedTheme)).toContain('--cms-accent:#ff0055;')
    expect(themeCss({ tokens: { accent: '#00ff88' } })).toContain(
      '--cms-accent:#00ff88;',
    )

    // Type-level check on defineCollection & defineBlock
    const samplePost: InferDoc<typeof postCol> = {
      headline: 'Launching TanStack CMS',
      excerpt: 'Schema as code with SQLite and MCP.',
      coverImage: '/api/media/hero-1',
      status: 'live',
      published: true,
    }
    const sampleHero: InferBlock<typeof heroBlock> = {
      _type: 'hero',
      heading: 'Welcome',
      subheading: 'Sub',
      image: '',
    }
    expect(sampleHero._type).toBe('hero')

    // cmsHead SEO & OpenGraph generation
    const headPublished = cmsHead(samplePost, {
      collection: postCol,
      canonicalUrl: 'https://example.com/blog/launching',
    })
    expect(headPublished.meta).toContainEqual({
      title: 'Launching TanStack CMS · Acme Docs',
    })
    expect(headPublished.meta).toContainEqual({
      name: 'description',
      content: 'Schema as code with SQLite and MCP.',
    })
    expect(headPublished.meta).toContainEqual({
      property: 'og:image',
      content: 'https://example.com/api/media/hero-1',
    })
    expect(headPublished.meta).toContainEqual({
      property: 'og:type',
      content: 'article',
    })
    expect(headPublished.links).toEqual([
      { rel: 'canonical', href: 'https://example.com/blog/launching' },
    ])

    // A draft gets noindex, nofollow by default; without a collection there
    // are no roles, so blocks don't stand in for the description or image
    const draftPage = {
      title: 'Draft Page',
      published: false,
      blocks: [
        {
          _type: 'hero',
          heading: 'Hero Title',
          subheading: 'Derived from hero block',
          image: '/api/media/block-img',
        },
      ],
    }
    const headDraft = cmsHead(draftPage)
    expect(headDraft.meta).toContainEqual({
      name: 'robots',
      content: 'noindex, nofollow',
    })
    expect(headDraft.meta.some((m) => m.name === 'description')).toBe(false)
    expect(headDraft.meta.some((m) => m.property === 'og:image')).toBe(false)
  })
})

describe('configured locales', () => {
  const note = defineCollection({
    name: 'note',
    label: 'Notes',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
  })

  it('leaves locale free-form without i18n', () => {
    defineCms({ collections: [note], blockTypes: [] })
    expect(contentLocales()).toBeUndefined()
    expect(schemaFor(note).parse({ title: 'x', locale: 'xx' }).locale).toBe(
      'xx',
    )
    expect(fillDerivedFields(note, { title: 'x' })).not.toHaveProperty('locale')
  })

  it('limits locale to configured codes and fills the default', () => {
    defineCms({
      collections: [note],
      blockTypes: [],
      i18n: {
        locales: [{ code: 'en', label: 'English' }, { code: 'de' }],
        defaultLocale: 'de',
      },
    })
    expect(contentLocales()?.defaultLocale).toBe('de')
    expect(schemaFor(note).parse({ title: 'x', locale: 'en' }).locale).toBe(
      'en',
    )
    expect(
      schemaFor(note).safeParse({ title: 'x', locale: 'fr' }).success,
    ).toBe(false)
    expect(fillDerivedFields(note, { title: 'x' }).locale).toBe('de')
    expect(fillDerivedFields(note, { title: 'x', locale: 'en' }).locale).toBe(
      'en',
    )
  })

  it('defaults to the first locale and rejects an unknown default', () => {
    defineCms({
      collections: [note],
      blockTypes: [],
      i18n: { locales: [{ code: 'fr' }, { code: 'en' }] },
    })
    expect(contentLocales()?.defaultLocale).toBe('fr')
    expect(() =>
      defineCms({
        collections: [note],
        blockTypes: [],
        i18n: { locales: [{ code: 'en' }], defaultLocale: 'de' },
      }),
    ).toThrow(/defaultLocale "de"/)
  })
})

describe('defineCollection threads the inferred doc type into hooks and path', () => {
  it('types hook args.doc and path(doc) as the inferred doc, not Record<string, unknown>', () => {
    defineCollection({
      name: 'article',
      label: 'Articles',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'views', label: 'Views', type: 'number' },
        { name: 'featured', label: 'Featured', type: 'boolean' },
      ],
      hooks: {
        preValidate: (args) => {
          // The hook's doc carries the declared fields with their value types,
          // not the loose Record<string, unknown> / Doc default.
          expectTypeOf(args.doc).toHaveProperty('title').toEqualTypeOf<string>()
          expectTypeOf(args.doc).toHaveProperty('views').toEqualTypeOf<number>()
          expectTypeOf(args.doc)
            .toHaveProperty('featured')
            .toEqualTypeOf<boolean>()
          expectTypeOf(args.doc).not.toEqualTypeOf<Record<string, unknown>>()
        },
        postRead: (args) => {
          expectTypeOf(args.doc).toHaveProperty('title').toEqualTypeOf<string>()
        },
      },
      path: (doc, id) => {
        expectTypeOf(doc).toHaveProperty('title').toEqualTypeOf<string>()
        expectTypeOf(doc).toHaveProperty('views').toEqualTypeOf<number>()
        expectTypeOf(doc).not.toEqualTypeOf<Record<string, unknown>>()
        expectTypeOf(id).toEqualTypeOf<string>()
        return `/article/${id}`
      },
    })
    // The assertions above run at type-check time; nothing to execute.
    expect(true).toBe(true)
  })
})
