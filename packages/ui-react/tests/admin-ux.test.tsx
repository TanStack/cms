// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import {
  ADMIN_THEME_STORAGE_KEY,
  resolveTheme,
  useAdminTheme,
} from '../src/lib/admin-theme'
import { CommandPalette } from '../src/components/command-palette'
import { AdminShell } from '../src/components/admin-shell'
import { renderWithCms } from './render'
import type {
  PaletteAction,
  PaletteDocSearch,
} from '../src/components/command-palette'
import type { Collection } from '@tanstack/cms-core'

const post: Collection = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
}
const page: Collection = {
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
}

/** Install a `prefers-color-scheme` matcher we can flip at will. */
function mockColorScheme(dark: boolean) {
  const listeners = new Set<() => void>()
  const mql = {
    matches: dark,
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  }
  window.matchMedia = vi.fn().mockReturnValue(mql) as never
  return {
    set(next: boolean) {
      mql.matches = next
      listeners.forEach((cb) => cb())
    },
  }
}

beforeEach(() => {
  defineCms({ collections: { post, page }, blockTypes: [] })
  localStorage.clear()
  document.documentElement.removeAttribute('data-cms-theme')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('resolveTheme', () => {
  it('resolves system against the OS preference', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
    expect(resolveTheme('light', true)).toBe('light')
  })
})

describe('useAdminTheme', () => {
  it('persists an explicit choice and applies it to the document', () => {
    mockColorScheme(false)
    const { result } = renderHook(() => useAdminTheme())
    act(() => result.current.setPreference('dark'))
    expect(localStorage.getItem(ADMIN_THEME_STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.getAttribute('data-cms-theme')).toBe('dark')
  })

  it('cycles light → dark → system', () => {
    mockColorScheme(false)
    localStorage.setItem(ADMIN_THEME_STORAGE_KEY, 'light')
    const { result } = renderHook(() => useAdminTheme())
    expect(result.current.preference).toBe('light')
    act(() => result.current.cycle())
    expect(result.current.preference).toBe('dark')
    act(() => result.current.cycle())
    expect(result.current.preference).toBe('system')
    act(() => result.current.cycle())
    expect(result.current.preference).toBe('light')
  })

  it('resolves "system" from prefers-color-scheme and tracks changes', () => {
    const scheme = mockColorScheme(true)
    const { result } = renderHook(() => useAdminTheme())
    expect(result.current.resolved).toBe('dark')
    expect(document.documentElement.getAttribute('data-cms-theme')).toBe('dark')
    act(() => scheme.set(false))
    expect(result.current.resolved).toBe('light')
    expect(document.documentElement.getAttribute('data-cms-theme')).toBe(
      'light',
    )
  })
})

describe('AdminShell theme toggle', () => {
  it('cycles the theme from the header button', async () => {
    mockColorScheme(false)
    localStorage.setItem(ADMIN_THEME_STORAGE_KEY, 'light')
    await renderWithCms(() => <AdminShell>body</AdminShell>, { role: 'editor' })
    const button = screen.getByRole('button', {
      name: /Switch theme \(currently Light\)/,
    })
    fireEvent.click(button)
    expect(localStorage.getItem(ADMIN_THEME_STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.getAttribute('data-cms-theme')).toBe('dark')
  })
})

describe('CommandPalette', () => {
  function palette(search?: PaletteDocSearch, onClose = vi.fn()) {
    const node = <CommandPalette open onClose={onClose} search={search} />
    return { node, onClose }
  }

  it('lists registry actions and filters them by query', async () => {
    const { node } = palette()
    await renderWithCms(() => node)
    const listbox = screen.getByRole('listbox')
    // Navigate + collection actions from the registry.
    expect(within(listbox).getByText('Go to Content')).toBeTruthy()
    expect(within(listbox).getByText('Go to Posts')).toBeTruthy()
    expect(within(listbox).getByText('New Pages')).toBeTruthy()

    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'Posts' },
    })
    expect(within(listbox).getByText('Go to Posts')).toBeTruthy()
    expect(within(listbox).queryByText('Go to Content')).toBeNull()
  })

  it('runs the active action with the keyboard and navigates', async () => {
    const run = vi.fn()
    const search: PaletteDocSearch = vi.fn(
      async (): Promise<Array<PaletteAction>> => [
        {
          id: 'doc:post:hello',
          group: 'documents',
          label: 'Hello world',
          run,
        },
      ],
    )
    const onClose = vi.fn()
    const { router } = await renderWithCms(() => (
      <CommandPalette open onClose={onClose} search={search} />
    ))
    const box = screen.getByRole('combobox')
    // First registry option runs a navigate and closes the palette.
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onClose).toHaveBeenCalled()
    await waitFor(() => expect(router.state.location.pathname).toBe('/content'))
  })

  it('moves the active option with arrow keys', async () => {
    const { node } = palette()
    await renderWithCms(() => node)
    const box = screen.getByRole('combobox')
    const options = () => screen.getAllByRole('option')
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(options()[0]!.getAttribute('aria-selected')).toBe('false')
    expect(options()[1]!.getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true')
  })

  it('searches documents through the injected backend', async () => {
    const search: PaletteDocSearch = vi.fn(
      async (): Promise<Array<PaletteAction>> => [
        {
          id: 'doc:post:hello',
          group: 'documents',
          label: 'Hello world',
          hint: 'in Posts',
          run: vi.fn(),
        },
      ],
    )
    const { node } = palette(search)
    await renderWithCms(() => node)
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'hello' },
    })
    await waitFor(() => expect(screen.getByText('Hello world')).toBeTruthy())
    expect(search).toHaveBeenCalled()
  })

  it('closes on escape', async () => {
    const onClose = vi.fn()
    await renderWithCms(() => <CommandPalette open onClose={onClose} />)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('traps focus on the input with Tab', async () => {
    await renderWithCms(() => <CommandPalette open onClose={vi.fn()} />)
    const box = screen.getByRole('combobox') as HTMLInputElement
    box.focus()
    fireEvent.keyDown(box, { key: 'Tab' })
    expect(document.activeElement).toBe(box)
  })

  it('renders nothing when closed', async () => {
    const { container } = await renderWithCms(() => (
      <CommandPalette open={false} onClose={vi.fn()} />
    ))
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })
})

describe('AdminShell command palette shortcut', () => {
  it('opens the palette on ⌘K', async () => {
    mockColorScheme(false)
    await renderWithCms(() => <AdminShell>body</AdminShell>, { role: 'editor' })
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => {
      fireEvent.keyDown(window, { key: 'k', metaKey: true })
    })
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
  })

  it('searches documents through the paletteSearch prop', async () => {
    mockColorScheme(false)
    const search: PaletteDocSearch = vi.fn(
      async (): Promise<Array<PaletteAction>> => [
        {
          id: 'doc:post:hello',
          group: 'documents',
          label: 'Hello world',
          run: vi.fn(),
        },
      ],
    )
    await renderWithCms(
      () => <AdminShell paletteSearch={search}>body</AdminShell>,
      { role: 'editor' },
    )
    act(() => {
      fireEvent.keyDown(window, { key: 'k', metaKey: true })
    })
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'hello' },
    })
    await waitFor(() => expect(screen.getByText('Hello world')).toBeTruthy())
    expect(search).toHaveBeenCalled()
  })
})
