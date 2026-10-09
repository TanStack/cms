import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  defineBlock,
  defineCollection,
  defineFieldType,
  emptyBlock,
  emptyDoc,
  getFieldTypeDefinition,
  isBuiltInFieldType,
  normalizeBlocks,
  runWithCmsConfig,
  schemaFor,
} from '../src/index'
import type { CmsConfig } from '../src/index'

const rating = defineFieldType({
  name: 'rating',
  hint: '1-5 stars',
  schema: (field) =>
    z
      .number()
      .int()
      .min(field.min ?? 1)
      .max(field.max ?? 5),
  defaultValue: 3,
})

const point = defineFieldType({
  name: 'point',
  schema: () => z.object({ x: z.number(), y: z.number() }),
  defaultValue: () => ({ x: 0, y: 0 }),
})

const review = defineCollection({
  name: 'review',
  label: 'Reviews',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'stars', label: 'Stars', type: 'rating' },
    { name: 'where', label: 'Where', type: 'point', required: true },
  ],
})

const config: CmsConfig = {
  collections: { review },
  blockTypes: [
    defineBlock({
      type: 'score',
      label: 'Score',
      fields: [{ name: 'stars', label: 'Stars', type: 'rating' }],
    }),
  ],
  fieldTypes: [rating, point],
}

describe('custom field types', () => {
  it('rejects redefining a built-in type', () => {
    expect(() =>
      defineFieldType({ name: 'text', schema: () => z.string() }),
    ).toThrow(/built-in/)
    expect(isBuiltInFieldType('text')).toBe(true)
    expect(isBuiltInFieldType('rating')).toBe(false)
  })

  it('resolves registered definitions from the config', () => {
    runWithCmsConfig(config, () => {
      expect(getFieldTypeDefinition('rating')?.hint).toBe('1-5 stars')
      expect(getFieldTypeDefinition('text')).toBeUndefined()
      expect(getFieldTypeDefinition('nope')).toBeUndefined()
    })
  })

  it('validates and defaults values through the definition', () => {
    runWithCmsConfig(config, () => {
      const schema = schemaFor(review)
      const ok = schema.parse({ title: 'A', where: { x: 1, y: 2 } })
      expect(ok.stars).toBe(3)
      expect(() =>
        schema.parse({ title: 'A', stars: 9, where: { x: 1, y: 2 } }),
      ).toThrow()
      expect(() => schema.parse({ title: 'A' })).toThrow()
      expect(emptyDoc(review)).toEqual({
        title: '',
        stars: 3,
        where: { x: 0, y: 0 },
      })
      expect(emptyBlock('score')).toEqual({ _type: 'score', stars: 3 })
    })
  })

  it('describes the field for agents with the hint', () => {
    runWithCmsConfig(config, () => {
      const json = z.toJSONSchema(schemaFor(review)) as {
        properties: Record<string, { description?: string }>
      }
      expect(json.properties.stars?.description).toContain('1-5 stars')
    })
  })

  it('coerces AI block output, falling back to the default', () => {
    runWithCmsConfig(config, () => {
      expect(
        normalizeBlocks([
          { _type: 'score', stars: 4 },
          { _type: 'score', stars: 'lots' },
        ]),
      ).toEqual([
        { _type: 'score', stars: 4 },
        { _type: 'score', stars: 3 },
      ])
    })
  })

  it('throws a helpful error for an unregistered type', () => {
    runWithCmsConfig({ ...config, fieldTypes: [] }, () => {
      expect(() => schemaFor(review)).toThrow(/defineFieldType/)
    })
  })
})
