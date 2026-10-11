// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { InterfaceRenderer } from '../src/components/interface-renderer'
import type { InterfaceResult } from '@tanstack/cms-core'

afterEach(cleanup)
function result(nodes: InterfaceResult['nodes']): InterfaceResult {
  return {
    nodes,
    rootIds: nodes.map((n) => n.id),
    state: { query: 'before' },
    generatedAt: '2026-10-11T00:00:00Z',
  }
}
describe('persistent interface renderer', () => {
  it('renders typed values and paginates/sorts rows without executing code in the browser', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      id: `row${i}`,
      title: `Recipe ${i + 1}`,
      minutes: i + 1,
    }))
    render(
      <InterfaceRenderer
        result={result([
          {
            id: 'recipes',
            type: 'table',
            props: {
              title: 'Recipes',
              columns: [
                { key: 'title', label: 'Name' },
                { key: 'minutes', label: 'Minutes' },
              ],
              rows,
            },
            children: [],
            dataSource: 'throw new Error("must never execute in browser")',
          },
        ])}
      />,
    )
    expect(screen.getByRole('cell', { name: 'Recipe 1' })).toBeTruthy()
    expect(screen.queryByRole('cell', { name: 'Recipe 25' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Next rows' }))
    expect(screen.getByRole('cell', { name: 'Recipe 25' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Previous rows' }))
    fireEvent.click(screen.getByRole('button', { name: 'Minutes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Minutes' }))
    expect(screen.getAllByRole('row')[1].textContent).toContain('Recipe 25')
  })
  it('dispatches controlled input/selection state and button actions', () => {
    const onStateChange = vi.fn(),
      onAction = vi.fn()
    const data = result([
      {
        id: 'search',
        type: 'input',
        props: { label: 'Search', stateKey: 'query' },
        children: [],
      },
      {
        id: 'records',
        type: 'table',
        props: {
          columns: [{ key: 'title', label: 'Recipe' }],
          rows: [{ id: 'cake', title: 'Cake' }],
          selectionKey: 'selected',
        },
        children: [],
      },
      {
        id: 'refresh',
        type: 'button',
        props: { label: 'Refresh' },
        children: [],
        handlers: { onPress: 'remote' },
      },
    ])
    render(
      <InterfaceRenderer
        result={data}
        onStateChange={onStateChange}
        onAction={onAction}
      />,
    )
    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'cake' },
    })
    expect(onStateChange).toHaveBeenCalledWith({ query: 'cake' })
    fireEvent.click(screen.getByRole('button', { name: 'View Cake' }))
    expect(onStateChange).toHaveBeenCalledWith({
      query: 'before',
      selected: 'cake',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(onAction).toHaveBeenCalledWith(data.nodes[2])
  })
  it('renders Markdown safely and disables snapshot interaction', () => {
    const { container } = render(
      <InterfaceRenderer
        disabled
        result={result([
          {
            id: 'body',
            type: 'markdown',
            props: { content: '## Instructions\n<script>alert(1)</script>' },
            children: [],
          },
          {
            id: 'refresh',
            type: 'button',
            props: { label: 'Refresh' },
            children: [],
            handlers: { onPress: 'remote' },
          },
        ])}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Instructions' })).toBeTruthy()
    expect(container.querySelector('script')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Refresh' }).hasAttribute('disabled'),
    ).toBe(true)
  })
})
