// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineCms, defineFieldType } from '@tanstack/cms-core'
import { CollectionSection, columnFields } from '../src/components/content-list'
import { FieldInput } from '../src/components/editor/field-input'
import { bindRenderers, defineRenderers } from '../src/lib/renderers'
import { renderWithCms } from './render'
import type {
  Collection,
  FieldCellProps,
  FieldInputProps,
} from '@tanstack/cms-core'

const product: Collection = {
  name: 'product',
  label: 'Products',
  titleField: 'title',
  admin: { columns: ['rating'] },
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'rating', label: 'Rating', type: 'rating' },
    { name: 'sku', label: 'SKU', type: 'text', input: 'sku' },
    {
      name: 'details',
      label: 'Details',
      type: 'group',
      fields: [{ name: 'code', label: 'Code', type: 'text', input: 'sku' }],
    },
  ],
}

beforeEach(() => {
  defineCms({
    collections: [product],
    blockTypes: [],
    fieldTypes: [
      defineFieldType({ name: 'rating', schema: () => z.number().min(0) }),
    ],
  })
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  bindRenderers({})
  vi.restoreAllMocks()
})

const field = (name: string) => product.fields.find((f) => f.name === name)!

const Sku = ({ field: f, value }: FieldInputProps) => (
  <output aria-label={`sku input ${f.name}`}>{String(value)}</output>
)
const Stars = ({ value }: FieldInputProps) => (
  <output aria-label="stars input">{'★'.repeat(Number(value))}</output>
)
const StarCell = ({ value }: FieldCellProps) => <>{`${String(value)} stars`}</>

function input(name: string, value: unknown, renderers?: object) {
  return renderWithCms(() => (
    <FieldInput
      field={field(name)}
      value={value as never}
      changed={false}
      onChange={() => {}}
      renderers={renderers}
    />
  ))
}

describe('defineRenderers inputs and fieldTypes', () => {
  it('rejects a non-component input, a built-in field type, and an unknown part', () => {
    expect(() => defineRenderers({ inputs: { sku: 1 } } as never)).toThrow(
      /`inputs.sku` must be a React component/,
    )
    expect(() =>
      defineRenderers({ fieldTypes: { text: { input: Sku } } }),
    ).toThrow(/`fieldTypes.text`: "text" is a built-in field type/)
    expect(() =>
      defineRenderers({ fieldTypes: { rating: { view: Stars } } } as never),
    ).toThrow(/takes React components as `input` and `cell`; got `view`/)
  })
})

describe('FieldInput custom inputs', () => {
  it('renders a named input from the renderers prop, in nested fields too', async () => {
    const renderers = defineRenderers({ inputs: { sku: Sku } })
    await input('sku', 'A-1', renderers)
    expect(screen.getByLabelText('sku input sku').textContent).toBe('A-1')
    cleanup()
    await input('details', { code: 'B-2' }, renderers)
    expect(screen.getByLabelText('sku input code').textContent).toBe('B-2')
  })

  it('falls back to the bound module, then to the type input with a warning', async () => {
    bindRenderers(defineRenderers({ inputs: { sku: Sku } }))
    await input('sku', 'A-1')
    expect(screen.getByLabelText('sku input sku')).toBeTruthy()
    cleanup()

    bindRenderers({})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await input('sku', 'A-1')
    expect(screen.getByRole('textbox', { name: /SKU/ })).toBeTruthy()
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/names input "sku", but no renderers bind it/),
    )
  })

  it('renders a custom field type input from fieldTypes, else the JSON editor', async () => {
    await input('rating', 3)
    expect(screen.queryByLabelText('stars input')).toBeNull()
    cleanup()
    bindRenderers(defineRenderers({ fieldTypes: { rating: { input: Stars } } }))
    await input('rating', 3)
    expect(screen.getByLabelText('stars input').textContent).toBe('★★★')
  })
})

describe('list cells', () => {
  it('offers a custom field type as a column only with a cell', () => {
    expect(columnFields('product').map((f) => f.name)).not.toContain('rating')
    const renderers = defineRenderers({
      fieldTypes: { rating: { cell: StarCell } },
    })
    expect(
      columnFields('product', undefined, renderers).map((f) => f.name),
    ).toContain('rating')
  })

  it('renders the cell from the renderers prop', async () => {
    await renderWithCms(() => (
      <CollectionSection
        collection="product"
        items={[
          {
            id: 'p1',
            collection: 'product',
            title: 'Kettle',
            published: true,
            pending: false,
            values: { rating: 4 },
          },
        ]}
        total={1}
        focused
        page={1}
        pageSize={25}
        sort={{ field: 'updatedAt', dir: 'desc' }}
        renderers={{ fieldTypes: { rating: { cell: StarCell } } }}
      />
    ))
    expect(screen.getByText('4 stars')).toBeTruthy()
  })
})
