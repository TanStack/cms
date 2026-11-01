/**
 * ⌘K / Ctrl+K command palette for the admin. Actions are registered from the
 * live route/collection registry (`collections()`, the fixed admin routes, and
 * plugin admin nav) so they stay in sync with what the app actually mounts.
 *
 * It also searches documents across every collection the session can read,
 * reusing the same `listDocumentSummaries` op the content list uses — the
 * search backend is injected through `PaletteSearchContext` so tests (and
 * custom admin shells) can swap it without a network.
 *
 * Keyboard-first and accessible: an ARIA combobox over a listbox, arrow/enter
 * selection, a focus trap while open, and escape (or a backdrop click) to
 * close.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  adminPath,
  canAccessCollection,
  collections,
  hasPermission,
  pluginAdminNav,
} from '@tanstack/cms-core'
import { listDocumentSummaries } from '@tanstack/cms-api/start'
import { useCmsAuth } from '../lib/auth'
import { adminT } from '../lib/i18n'
import type { AdminMessageId } from '../lib/i18n'

/** One row in the palette. */
export interface PaletteAction {
  id: string
  /** `navigate`, `create`, or `document` — drives the grouping. */
  group: 'navigate' | 'create' | 'documents'
  label: string
  /** Secondary text (e.g. the collection a document lives in). */
  hint?: string
  run: () => void
}

export type PaletteDocSearch = (
  query: string,
  signal: AbortSignal,
) => Promise<Array<PaletteAction>>

const GROUP_LABEL: Record<PaletteAction['group'], AdminMessageId> = {
  navigate: 'palette.group.navigate',
  create: 'palette.group.create',
  documents: 'palette.group.documents',
}
const GROUP_ORDER: Array<PaletteAction['group']> = [
  'navigate',
  'create',
  'documents',
]

/** Documents to show per collection in a palette search. */
const PER_COLLECTION = 5

/**
 * Document search backend. Default: query every readable collection for a few
 * matches and merge them. Swap via `PaletteSearchContext.Provider` in tests.
 */
export const PaletteSearchContext = createContext<PaletteDocSearch | null>(null)

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const navigate = useNavigate()
  const session = useCmsAuth()
  const injectedSearch = useContext(PaletteSearchContext)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [docActions, setDocActions] = useState<Array<PaletteAction>>([])
  const [searching, setSearching] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  const go = useCallback(
    (fn: () => void) => {
      onClose()
      fn()
    },
    [onClose],
  )

  // Static actions derived from the registry: jump to a collection or an admin
  // route, and create a new document in a writable collection.
  const staticActions = useMemo<Array<PaletteAction>>(() => {
    if (!hasPermission(session, 'content.read')) return []
    const readable = Object.values(collections()).filter((c) =>
      canAccessCollection(session, c, 'read'),
    )
    const actions: Array<PaletteAction> = [
      {
        id: 'nav:content',
        group: 'navigate',
        label: adminT('palette.go.content'),
        run: () => void navigate({ to: adminPath('/content') }),
      },
    ]
    if (session.ai?.text && hasPermission(session, 'agent.use')) {
      actions.push({
        id: 'nav:agent',
        group: 'navigate',
        label: adminT('palette.go.agent'),
        run: () => void navigate({ to: adminPath('/agent') }),
      })
    }
    actions.push({
      id: 'nav:review',
      group: 'navigate',
      label: adminT('palette.go.review'),
      run: () => void navigate({ to: adminPath('/review') }),
    })
    for (const item of pluginAdminNav()) {
      if (!hasPermission(session, item.permission ?? 'content.read')) continue
      actions.push({
        id: `nav:plugin:${item.to}`,
        group: 'navigate',
        label: adminT('palette.go.collection', { label: item.label }),
        // Plugin admin routes are registered at runtime and aren't in the
        // generated route union, so the dynamic path can't be statically typed.
        run: () => void navigate({ to: adminPath(item.to) as never }),
      })
    }
    if (hasPermission(session, 'settings.manage')) {
      actions.push({
        id: 'nav:settings',
        group: 'navigate',
        label: adminT('palette.go.settings'),
        run: () => void navigate({ to: adminPath('/settings') }),
      })
    }
    for (const c of readable) {
      actions.push({
        id: `nav:collection:${c.name}`,
        group: 'navigate',
        label: adminT('palette.go.collection', { label: c.label }),
        run: () =>
          void navigate({
            to: adminPath('/content'),
            search: { collection: c.name },
          }),
      })
      if (!c.isSingleton && canAccessCollection(session, c, 'create')) {
        actions.push({
          id: `create:${c.name}`,
          group: 'create',
          label: adminT('palette.create.new', { label: c.label }),
          run: () =>
            void navigate({
              to: adminPath('/content'),
              search: { collection: c.name },
            }),
        })
      }
    }
    return actions
  }, [navigate, session])

  // Default document search: fan out across readable collections.
  const defaultSearch = useCallback<PaletteDocSearch>(
    async (q, signal) => {
      const readable = Object.values(collections()).filter((c) =>
        canAccessCollection(session, c, 'read'),
      )
      const results = await Promise.all(
        readable.map(async (c) => {
          const { items } = await listDocumentSummaries({
            data: { collection: c.name, search: q, limit: PER_COLLECTION },
          })
          return items.map(
            (item): PaletteAction => ({
              id: `doc:${c.name}:${item.id}`,
              group: 'documents',
              label: item.title || item.id,
              hint: adminT('palette.docIn', { label: c.label }),
              run: () =>
                void navigate({
                  to: adminPath('/edit/$collection/$id'),
                  params: { collection: c.name, id: item.id },
                }),
            }),
          )
        }),
      )
      if (signal.aborted) return []
      return results.flat()
    },
    [navigate, session],
  )

  const runSearch = injectedSearch ?? defaultSearch

  // Debounce the document search; abort stale requests. Guard the no-query
  // branch so it never sets a fresh `[]` on every render (which would loop
  // when `runSearch`'s identity changes each render).
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (q.length < 2) {
      setDocActions((prev) => (prev.length === 0 ? prev : []))
      setSearching((prev) => (prev ? false : prev))
      return
    }
    const controller = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      runSearch(q, controller.signal)
        .then((actions) => {
          if (!controller.signal.aborted) setDocActions(actions)
        })
        .catch(() => {
          if (!controller.signal.aborted) setDocActions([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false)
        })
    }, 200)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [open, query, runSearch])

  // Filter static actions client-side by label; documents are server-filtered.
  const filtered = useMemo<Array<PaletteAction>>(() => {
    const q = query.trim().toLowerCase()
    const matches = q
      ? staticActions.filter((a) => a.label.toLowerCase().includes(q))
      : staticActions
    return [...matches, ...docActions]
  }, [staticActions, docActions, query])

  // Reset transient state whenever the palette opens.
  useEffect(() => {
    if (open) {
      setQuery('')
      setActive(0)
      setDocActions([])
      setSearching(false)
      // Focus the input on the next frame so the dialog is mounted.
      const id = requestAnimationFrame(() => inputRef.current?.focus())
      return () => cancelAnimationFrame(id)
    }
  }, [open])

  // Keep the active index in range as the result set changes.
  useEffect(() => {
    setActive((i) =>
      filtered.length === 0 ? 0 : Math.min(i, filtered.length - 1),
    )
  }, [filtered.length])

  if (!open) return null

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) =>
        filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length,
      )
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const action = filtered[active]
      if (action) go(action.run)
      return
    }
    if (e.key === 'Tab') {
      // Simple focus trap: only the input is focusable, so keep focus there.
      e.preventDefault()
      inputRef.current?.focus()
    }
  }

  const optionId = (index: number) => `${listId}-opt-${index}`
  let renderIndex = -1

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--cms-admin-overlay)] px-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={adminT('palette.title')}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--cms-admin-border)] bg-[var(--cms-admin-surface)] text-[var(--cms-admin-fg)] shadow-2xl"
        onKeyDown={onKeyDown}
      >
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={
            filtered.length > 0 ? optionId(active) : undefined
          }
          aria-label={adminT('palette.placeholder')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          placeholder={adminT('palette.placeholder')}
          className="w-full border-b border-[var(--cms-admin-border)] bg-transparent px-4 py-3 text-sm outline-none placeholder:text-[var(--cms-admin-faint)]"
        />
        <ul
          id={listId}
          role="listbox"
          aria-label={adminT('palette.title')}
          className="max-h-[50vh] overflow-y-auto py-1"
        >
          {GROUP_ORDER.map((group) => {
            const groupActions = filtered.filter((a) => a.group === group)
            if (groupActions.length === 0) return null
            return (
              <li key={group} role="presentation">
                <p className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--cms-admin-faint)]">
                  {adminT(GROUP_LABEL[group])}
                </p>
                <ul role="presentation">
                  {groupActions.map((action) => {
                    renderIndex += 1
                    const index = renderIndex
                    const selected = index === active
                    return (
                      <li
                        key={action.id}
                        id={optionId(index)}
                        role="option"
                        aria-selected={selected}
                        onMouseEnter={() => setActive(index)}
                        onMouseDown={(e) => {
                          e.preventDefault()
                          go(action.run)
                        }}
                        className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-2 text-sm ${
                          selected
                            ? 'bg-[var(--cms-admin-accent)] text-[var(--cms-admin-accent-fg)]'
                            : 'text-[var(--cms-admin-fg)]'
                        }`}
                      >
                        <span className="truncate">{action.label}</span>
                        {action.hint && (
                          <span
                            className={`shrink-0 text-xs ${
                              selected
                                ? 'text-[var(--cms-admin-accent-fg)]'
                                : 'text-[var(--cms-admin-faint)]'
                            }`}
                          >
                            {action.hint}
                          </span>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </li>
            )
          })}
          {filtered.length === 0 && (
            <li
              role="presentation"
              className="px-4 py-6 text-center text-sm text-[var(--cms-admin-faint)]"
            >
              {searching
                ? adminT('palette.searching')
                : adminT('palette.empty')}
            </li>
          )}
        </ul>
        <p className="border-t border-[var(--cms-admin-border)] px-4 py-2 text-[11px] text-[var(--cms-admin-faint)]">
          {adminT('palette.hint')}
        </p>
      </div>
    </div>
  )
}
