import { beforeEach, describe, expect, it } from 'vitest'
import {
  defineCms,
  dataFieldSchema,
  dataFieldsSchema,
  schemaFor,
  emptyDoc,
  compareFieldDefinitions,
  applyFieldAdditions,
  DATA_FIELD_MAX_DEPTH,
} from '../src/index'
import type { DataField, Field, Doc } from '../src/index'

const ingredients = (): DataField => ({
  name: 'ingredients',
  label: 'Ingredients',
  type: 'array',
  max: 20,
  fields: [
    { name: 'name', label: 'Ingredient', type: 'text', required: true },
    {
      name: 'quantity',
      label: 'Quantity',
      type: 'number',
      min: 0,
      defaultValue: 0,
    },
    {
      name: 'unit',
      label: 'Unit',
      type: 'select',
      options: ['g', 'each'],
      defaultValue: 'g',
    },
  ],
})
beforeEach(() => defineCms({ collections: [], blockTypes: [] }))
describe('CMS data field definitions', () => {
  it('validates recipe array/object metadata and enforces typed nested record values', () => {
    const fields = dataFieldsSchema.parse([
      ingredients(),
      {
        name: 'nutrition',
        label: 'Nutrition',
        type: 'group',
        fields: [
          {
            name: 'servings',
            label: 'Servings',
            type: 'number',
            defaultValue: 4,
          },
        ],
      },
    ])
    const recipe = {
      name: 'recipe',
      label: 'Recipes',
      titleField: 'title',
      fields,
    }
    expect(
      schemaFor(recipe).parse({
        ingredients: [{ name: 'Flour', quantity: 250, unit: 'g' }],
      }),
    ).toMatchObject({
      ingredients: [{ name: 'Flour', quantity: 250, unit: 'g' }],
      nutrition: { servings: 4 },
    })
    expect(
      schemaFor(recipe).safeParse({
        ingredients: [{ name: 'Flour', quantity: '250', unit: 'g' }],
      }).success,
    ).toBe(false)
    expect(
      schemaFor(recipe).safeParse({
        ingredients: [{ name: '', quantity: 250, unit: 'g' }],
      }).success,
    ).toBe(false)
    expect(
      schemaFor(recipe).safeParse({
        ingredients: Array.from({ length: 21 }, () => ({
          name: 'Flour',
          quantity: 1,
          unit: 'g',
        })),
      }).success,
    ).toBe(false)
  })
  it('rejects duplicate sibling names, invalid nested defaults and executable metadata', () => {
    expect(
      dataFieldSchema.safeParse({
        ...ingredients(),
        fields: [ingredients().fields![0], ingredients().fields![0]],
      }).success,
    ).toBe(false)
    expect(
      dataFieldSchema.safeParse({
        ...ingredients(),
        defaultValue: [{ name: 'Flour', quantity: '250' }],
      }).success,
    ).toBe(false)
    expect(
      dataFieldSchema.safeParse({
        ...ingredients(),
        fields: [
          { name: 'name', label: 'Name', type: 'text', validate: () => true },
        ],
      }).success,
    ).toBe(false)
    expect(
      dataFieldSchema.safeParse({
        ...ingredients(),
        fields: [{ name: 'constructor', label: 'Name', type: 'text' }],
      }).success,
    ).toBe(false)
    expect(
      dataFieldSchema.safeParse({
        name: 'ingredients',
        label: 'Ingredients',
        type: 'array',
        fields: [],
      }).success,
    ).toBe(false)
    expect(
      dataFieldSchema.safeParse({
        name: 'title',
        label: 'Title',
        type: 'text',
        fields: ingredients().fields,
      }).success,
    ).toBe(false)
    expect(
      dataFieldSchema.safeParse({ ...ingredients(), min: 1.5 }).success,
    ).toBe(false)
  })
  it('enforces depth/total field limits before parsing recursive descriptors', () => {
    let nested: DataField = {
      name: 'leaf',
      label: 'Leaf',
      type: 'text',
      required: false,
    }
    for (let depth = 1; depth < DATA_FIELD_MAX_DEPTH; depth++)
      nested = {
        name: `level${depth}`,
        label: 'Level',
        type: 'group',
        fields: [nested],
      }
    expect(dataFieldSchema.safeParse(nested).success).toBe(true)
    expect(dataFieldsSchema.safeParse([nested]).success).toBe(true)
    const tooDeep = {
      name: 'tooDeep',
      label: 'Too deep',
      type: 'group',
      fields: [nested],
    }
    expect(dataFieldSchema.safeParse(tooDeep).success).toBe(false)
    const cycle = {
      name: 'cycle',
      label: 'Cycle',
      type: 'group',
      fields: [] as Array<unknown>,
    }
    cycle.fields.push(cycle)
    expect(dataFieldSchema.safeParse(cycle).success).toBe(false)
    const large = Array.from({ length: 100 }, (_, i) => ({
      name: `group${i}`,
      label: 'Group',
      type: 'group',
      fields: [
        { name: 'first', label: 'First', type: 'text' },
        { name: 'second', label: 'Second', type: 'text' },
      ],
    }))
    expect(dataFieldsSchema.safeParse(large).success).toBe(false)
  })
  it('honors and validates explicit object/array defaults, including nested defaults', () => {
    const array: DataField = {
      ...ingredients(),
      defaultValue: [{ name: 'Flour', quantity: 250 }],
    }
    const group: DataField = {
      name: 'nutrition',
      label: 'Nutrition',
      type: 'group',
      defaultValue: { servings: 4 },
      fields: [
        {
          name: 'servings',
          label: 'Servings',
          type: 'number',
          min: 1,
          defaultValue: 1,
        },
        {
          name: 'note',
          label: 'Note',
          type: 'text',
          required: false,
          defaultValue: 'estimated',
        },
      ],
    }
    expect(dataFieldsSchema.safeParse([array, group]).success).toBe(true)
    const collection = {
      name: 'recipe',
      label: 'Recipes',
      titleField: '',
      fields: [array, group],
    }
    expect(schemaFor(collection).parse({})).toMatchObject({
      ingredients: [{ name: 'Flour', quantity: 250, unit: 'g' }],
      nutrition: { servings: 4, note: 'estimated' },
    })
    expect(schemaFor(collection).parse(emptyDoc(collection))).toMatchObject({
      ingredients: [{ name: 'Flour', quantity: 250, unit: 'g' }],
      nutrition: { servings: 4, note: 'estimated' },
    })
    expect(
      dataFieldSchema.safeParse({
        ...array,
        defaultValue: [{ name: 'Flour', quantity: 250, hidden: 'discarded' }],
      }).success,
    ).toBe(false)
    expect(
      schemaFor({ ...collection, fields: [{ ...array, min: 2 }] }).safeParse({})
        .success,
    ).toBe(false)
  })
})
describe('CMS additive nested field evolution', () => {
  const before = (): Array<Field> => [
    ingredients(),
    {
      name: 'nutrition',
      label: 'Nutrition',
      type: 'group',
      fields: [
        {
          name: 'servings',
          label: 'Servings',
          type: 'number',
          required: false,
        },
      ],
    },
  ]
  const after = (): Array<Field> =>
    before().map((field) => ({
      ...field,
      fields: [
        ...field.fields!,
        {
          name: 'notes',
          label: 'Notes',
          type: 'text',
          required: false,
          defaultValue: 'new',
        },
      ],
    }))
  it('describes nested additions/labels and rejects destructive changes at any depth', () => {
    const next = after()
    next[0]!.fields![0]!.label = 'Ingredient name'
    expect(compareFieldDefinitions(before(), next)).toMatchObject({
      additions: [{ path: 'ingredients.notes' }, { path: 'nutrition.notes' }],
      labels: [
        {
          path: 'ingredients.name',
          before: 'Ingredient',
          after: 'Ingredient name',
        },
      ],
      errors: [],
    })
    const removed = before()
    removed[0]!.fields!.pop()
    expect(
      compareFieldDefinitions(before(), removed).errors.join(' '),
    ).toContain('ingredients.unit')
    const changed = before()
    changed[0]!.fields![1]!.type = 'text'
    expect(
      compareFieldDefinitions(before(), changed).errors.join(' '),
    ).toContain('ingredients.quantity')
  })
  it('fills defaults in each array item and object while preserving order, values, unknown data and input immutability', () => {
    const original: {
      title: string
      ingredients: Array<Doc>
      nutrition: Doc
      _revision: number
    } = {
      title: 'Cake',
      ingredients: [
        { name: 'Flour', quantity: 250, unit: 'g', legacy: 'keep' },
        { name: 'Eggs', quantity: 2, unit: 'each', notes: 'already set' },
      ],
      nutrition: { servings: 6 },
      _revision: 3,
    }
    const migrated = applyFieldAdditions(original, before(), after())
    expect(migrated).toEqual({
      title: 'Cake',
      ingredients: [
        {
          name: 'Flour',
          quantity: 250,
          unit: 'g',
          legacy: 'keep',
          notes: 'new',
        },
        { name: 'Eggs', quantity: 2, unit: 'each', notes: 'already set' },
      ],
      nutrition: { servings: 6, notes: 'new' },
      _revision: 3,
    })
    expect(original.ingredients[0]).not.toHaveProperty('notes')
    expect(applyFieldAdditions(migrated, before(), after())).toEqual(migrated)
  })
  it('creates defaults for missing groups and traverses arrays inside groups inside array items', () => {
    const old: Array<Field> = [
      {
        name: 'sections',
        label: 'Sections',
        type: 'array',
        fields: [
          {
            name: 'content',
            label: 'Content',
            type: 'group',
            fields: [ingredients()],
          },
        ],
      },
    ]
    const next = structuredClone(old)
    next[0]!.fields![0]!.fields![0]!.fields!.push({
      name: 'notes',
      label: 'Notes',
      type: 'text',
      required: false,
      defaultValue: 'sifted',
    })
    const input = {
      sections: [
        {
          content: {
            ingredients: [{ name: 'Flour', quantity: 250, unit: 'g' }],
          },
        },
      ],
    }
    expect(applyFieldAdditions(input, old, next).sections).toEqual([
      {
        content: {
          ingredients: [
            { name: 'Flour', quantity: 250, unit: 'g', notes: 'sifted' },
          ],
        },
      },
    ])
    expect(applyFieldAdditions({}, before(), after()).nutrition).toMatchObject({
      servings: 0,
      notes: 'new',
    })
  })
  it('does not replace malformed values with defaults, leaving them for record validation', () => {
    const record = { ingredients: ['invalid'], nutrition: 'invalid' }
    expect(applyFieldAdditions(record, before(), after())).toEqual(record)
    expect(
      schemaFor({
        name: 'recipe',
        label: 'Recipes',
        titleField: '',
        fields: after(),
      }).safeParse(record).success,
    ).toBe(false)
  })
})
