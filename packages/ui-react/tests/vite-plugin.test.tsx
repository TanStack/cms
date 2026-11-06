// @vitest-environment happy-dom
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, render } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { tanstackCms } from '../src/vite'

const plugin = tanstackCms()
const ssr = (id: string) => plugin.resolveId(id, undefined, { ssr: true })

const SHIM_SPECIFIERS = [
  'use-sync-external-store',
  'use-sync-external-store/shim',
  'use-sync-external-store/shim/index.js',
]
const WITH_SELECTOR_SPECIFIERS = [
  'use-sync-external-store/with-selector',
  'use-sync-external-store/with-selector.js',
  'use-sync-external-store/shim/with-selector',
  'use-sync-external-store/shim/with-selector.js',
]

describe('tanstackCms() in SSR', () => {
  it('serves the use-sync-external-store entry points as ESM', () => {
    const shimIds = new Set(SHIM_SPECIFIERS.map(ssr))
    const selectorIds = new Set(WITH_SELECTOR_SPECIFIERS.map(ssr))
    expect(shimIds.size).toBe(1)
    expect(selectorIds.size).toBe(1)
    const [shimId] = [...shimIds]
    const [selectorId] = [...selectorIds]
    expect(shimId).not.toBe(selectorId)
    expect(plugin.load(shimId!)).toContain("from 'react'")
    expect(plugin.load(selectorId!)).toContain(
      'export function useSyncExternalStoreWithSelector',
    )
  })

  it('leaves client builds, other specifiers and other modules alone', () => {
    for (const id of [...SHIM_SPECIFIERS, ...WITH_SELECTOR_SPECIFIERS]) {
      expect(plugin.resolveId(id, undefined, { ssr: false })).toBeUndefined()
      expect(plugin.resolveId(id, undefined)).toBeUndefined()
    }
    expect(ssr('use-sync-external-store/shim/index.native')).toBeUndefined()
    expect(ssr('react')).toBeUndefined()
    expect(plugin.load('/src/main.tsx')).toBeUndefined()
  })
})

describe('the served useSyncExternalStoreWithSelector', () => {
  // Inside the package, so the module's `import … from 'react'` resolves.
  const dir = join(import.meta.dirname, '../.generated/vite-plugin-test')
  afterEach(cleanup)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  async function load() {
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'with-selector.mjs')
    writeFileSync(
      file,
      plugin.load(ssr('use-sync-external-store/shim/with-selector')!)!,
    )
    return (await import(/* @vite-ignore */ file)) as {
      useSyncExternalStoreWithSelector: <T, S>(
        subscribe: (onChange: () => void) => () => void,
        getSnapshot: () => T,
        getServerSnapshot: (() => T) | undefined,
        selector: (snapshot: T) => S,
        isEqual?: (a: S, b: S) => boolean,
      ) => S
    }
  }

  function createStore(count: number) {
    let state = { count, label: 'a' }
    const listeners = new Set<() => void>()
    return {
      get: () => state,
      set: (next: typeof state) => {
        state = next
        for (const listener of listeners) listener()
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
  }

  it('renders the selection on the server and follows store updates', async () => {
    const { useSyncExternalStoreWithSelector } = await load()
    const store = createStore(1)
    function Count() {
      const count = useSyncExternalStoreWithSelector(
        store.subscribe,
        store.get,
        store.get,
        (s) => s.count,
      )
      return <span>{`count ${count}`}</span>
    }
    expect(renderToString(<Count />)).toBe('<span>count 1</span>')
    const view = render(<Count />)
    expect(view.container.textContent).toBe('count 1')
    act(() => store.set({ count: 2, label: 'a' }))
    expect(view.container.textContent).toBe('count 2')
  })

  it('skips the re-render while isEqual says the selection is unchanged', async () => {
    const { useSyncExternalStoreWithSelector } = await load()
    const store = createStore(1)
    let renders = 0
    function Count() {
      const selection = useSyncExternalStoreWithSelector(
        store.subscribe,
        store.get,
        undefined,
        (s) => ({ count: s.count }),
        (a, b) => a.count === b.count,
      )
      renders++
      return <span>{`count ${selection.count}`}</span>
    }
    const view = render(<Count />)
    expect(renders).toBe(1)
    act(() => store.set({ count: 1, label: 'b' }))
    expect(renders).toBe(1)
    act(() => store.set({ count: 3, label: 'b' }))
    expect(renders).toBe(2)
    expect(view.container.textContent).toBe('count 3')
  })
})
