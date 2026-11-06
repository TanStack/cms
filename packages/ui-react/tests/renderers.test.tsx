// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { BlockView, BlocksView } from '../src/components/blocks-view'
import { bindRenderers, defineRenderers } from '../src/lib/renderers'
import type { BlockRendererProps } from '../src/lib/renderers'

beforeEach(() => {
  defineCms({
    collections: [],
    blockTypes: [
      {
        type: 'quote',
        label: 'Quote',
        fields: [{ name: 'text', label: 'Text', type: 'text' }],
      },
    ],
  })
})

afterEach(() => {
  cleanup()
  bindRenderers({})
})

const tagged =
  (tag: string) =>
  ({ block }: BlockRendererProps) => <p>{`${tag}: ${String(block.text)}`}</p>

describe('defineRenderers', () => {
  it('returns the renderers as given', () => {
    const renderers = { blocks: { quote: tagged('own') } }
    expect(defineRenderers(renderers)).toBe(renderers)
  })

  it('rejects a non-object, an unknown key, and a non-component', () => {
    expect(() => defineRenderers(null as never)).toThrow(
      /renderers must be an object/,
    )
    expect(() => defineRenderers({ nope: {} } as never)).toThrow(
      /unknown key `nope`. Renderers take: blocks, inputs, fieldTypes/,
    )
    expect(() => defineRenderers({ blocks: 'x' } as never)).toThrow(
      /`blocks` must be an object keyed by name/,
    )
    expect(() => defineRenderers({ blocks: { quote: 'x' } } as never)).toThrow(
      /`blocks.quote` must be a React component/,
    )
  })

  it('checks the bound module too', () => {
    expect(() => bindRenderers(undefined)).toThrow(
      /createRoutes renderers module: renderers must be an object/,
    )
  })
})

describe('BlockView renderer resolution', () => {
  const quote = { _type: 'quote', text: 'Ship it' }

  it('falls back to the generic field view', () => {
    render(<BlockView block={quote} />)
    expect(screen.getByText('Ship it')).toBeTruthy()
    expect(screen.queryByText(/: Ship it/)).toBeNull()
  })

  it('uses the bound renderers module over the generic view', () => {
    bindRenderers(defineRenderers({ blocks: { quote: tagged('bound') } }))
    render(<BlockView block={quote} />)
    expect(screen.getByText('bound: Ship it')).toBeTruthy()
  })

  it('prefers the renderers prop over the bound module', () => {
    bindRenderers(defineRenderers({ blocks: { quote: tagged('bound') } }))
    render(
      <BlocksView
        blocks={[quote]}
        renderers={{ blocks: { quote: tagged('prop') } }}
      />,
    )
    expect(screen.getByText('prop: Ship it')).toBeTruthy()
  })

  it('lets an app renderer replace a built-in', () => {
    render(
      <BlockView
        block={{ _type: 'hero', heading: 'Big idea', text: 'Big idea' }}
        renderers={{ blocks: { hero: tagged('hero') } }}
      />,
    )
    expect(screen.getByText('hero: Big idea')).toBeTruthy()
  })

  it('ignores inherited keys on a renderer map', () => {
    render(<BlockView block={{ _type: 'constructor', text: 'Odd' }} />)
    expect(screen.getByText('Odd')).toBeTruthy()
  })
})
