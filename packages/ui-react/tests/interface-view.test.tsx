// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { defineCms } from '@tanstack/cms-core'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
import type { InterfaceResult } from '@tanstack/cms-core'
import { InterfaceView } from '../src/components/interface-renderer'

const api = vi.hoisted(() => ({
  readInterface: vi.fn(),
  refreshInterfaceComponents: vi.fn(),
  dispatchInterfaceEvent: vi.fn(),
}))
vi.mock('@tanstack/cms-api/start', () => api)
class Stream extends EventTarget {
  static current: Stream
  onmessage?: (frame: MessageEvent) => void
  onerror?: () => void
  constructor() {
    super()
    Stream.current = this
  }
  close() {}
  change(collection: string) {
    this.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify({ event: 'change', collection, id: 'changed' }),
      }),
    )
  }
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
const result = (a: number, b: number): InterfaceResult => ({
  rootIds: ['a', 'b'],
  state: {},
  generatedAt: '2026-10-11T00:00:00Z',
  nodes: [
    { id: 'a', type: 'metric', props: { label: 'A', value: a }, children: [] },
    { id: 'b', type: 'metric', props: { label: 'B', value: b }, children: [] },
  ],
  subscriptions: { a: ['recipes'], b: ['sales'] },
})
it('keeps invalidations from an interrupted partial refresh when another collection changes', async () => {
  defineCms({
    collections: [],
    blockTypes: [],
    interfaces: {
      collection: 'interfaces',
      runtime: quickjsInterfaceRuntime(),
    },
  })
  vi.stubGlobal('EventSource', Stream)
  const view = {
    title: 'Live report',
    mode: 'live',
    revision: 1,
    result: result(1, 10),
  }
  api.readInterface.mockResolvedValue(view)
  const pending: Array<(value: unknown) => void> = []
  api.refreshInterfaceComponents.mockImplementation(
    () => new Promise((resolve) => pending.push(resolve)),
  )
  render(<InterfaceView id="live" kind="report" />)
  await screen.findByRole('heading', { name: 'Live report' })
  // The stream opens in a passive effect that can run after the heading paints.
  await waitFor(() => expect(Stream.current).toBeDefined())
  act(() => Stream.current.dispatchEvent(new Event('connected')))
  await waitFor(() => expect(api.readInterface).toHaveBeenCalledTimes(2))
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Refresh data' })
        .hasAttribute('disabled'),
    ).toBe(false),
  )
  act(() => Stream.current.change('recipes'))
  await waitFor(() =>
    expect(api.refreshInterfaceComponents).toHaveBeenCalledTimes(1),
  )
  act(() => Stream.current.change('sales'))
  await waitFor(() =>
    expect(api.refreshInterfaceComponents).toHaveBeenCalledTimes(2),
  )
  expect(
    api.refreshInterfaceComponents.mock.calls[1][0].data.componentIds,
  ).toEqual(['a', 'b'])
  await act(async () => {
    pending[0]({
      ...view,
      partial: true,
      result: { ...result(2, 10), nodes: result(2, 10).nodes.slice(0, 1) },
    })
    pending[1]({ ...view, partial: true, result: result(2, 20) })
  })
  expect(screen.getByText('2', { exact: true })).toBeTruthy()
  expect(screen.getByText('20', { exact: true })).toBeTruthy()
  expect(api.readInterface).toHaveBeenCalledTimes(2)
})
