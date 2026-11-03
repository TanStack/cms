import { useEffect, useState, useRef } from 'react'
import {
  readInterface,
  dispatchInterfaceEvent,
  refreshInterfaceComponents,
} from '@tanstack/cms-api/start'
import { getCmsConfig } from '@tanstack/cms-core'
import type {
  InterfaceNode,
  InterfaceResult,
  InterfaceState,
  JsonValue,
} from '@tanstack/cms-core'
import { Markdown } from '../lib/markdown'

const object = (
  value: JsonValue | undefined,
): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: JsonValue | undefined) =>
  typeof value === 'string'
    ? value
    : value == null
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value)
interface Props {
  result: InterfaceResult
  disabled?: boolean
  onStateChange?: (state: InterfaceState) => void
  onAction?: (node: InterfaceNode) => void
}
/** The browser renders approved components; saved TypeScript runs only on the server. */
export function InterfaceRenderer({
  result,
  disabled = false,
  onStateChange,
  onAction,
}: Props) {
  const nodes = new Map(result.nodes.map((n) => [n.id, n]))
  function renderNode(id: string) {
    const node = nodes.get(id)
    if (!node) return null
    const p = node.props
    const children = node.children.map(renderNode)
    const change = (value: JsonValue) =>
      onStateChange?.({ ...result.state, [str(p.stateKey)]: value })
    switch (node.type) {
      case 'stack':
        return (
          <div key={id} className="cms-interface-stack">
            {children}
          </div>
        )
      case 'grid':
        return (
          <div
            key={id}
            className="cms-interface-grid"
            style={{
              gridTemplateColumns: `repeat(${Math.min(4, Math.max(1, Number(p.columns) || 2))}, minmax(0, 1fr))`,
            }}
          >
            {children}
          </div>
        )
      case 'card':
        return (
          <section key={id} className="cms-interface-card">
            {p.title && <h2>{str(p.title)}</h2>}
            {children}
          </section>
        )
      case 'text':
        return <p key={id}>{str(p.content)}</p>
      case 'markdown':
        return (
          <div key={id} className="cms-interface-markdown">
            <Markdown>{str(p.content)}</Markdown>
          </div>
        )
      case 'metric':
        return (
          <div key={id} className="cms-interface-card">
            <div>{str(p.label)}</div>
            <strong className="cms-interface-metric">{str(p.value)}</strong>
          </div>
        )
      case 'input':
        return (
          <label key={id} className="cms-interface-control">
            {str(p.label)}
            <input
              value={str(result.state[str(p.stateKey)])}
              placeholder={str(p.placeholder)}
              disabled={disabled || !onStateChange}
              onChange={(e) => change(e.target.value)}
            />
          </label>
        )
      case 'select':
        return (
          <label key={id} className="cms-interface-control">
            {str(p.label)}
            <select
              value={str(result.state[str(p.stateKey)])}
              disabled={disabled || !onStateChange}
              onChange={(e) => change(e.target.value)}
            >
              {(Array.isArray(p.options) ? p.options : [])
                .filter(object)
                .map((option, i) => (
                  <option key={i} value={str(option.value)}>
                    {str(option.label)}
                  </option>
                ))}
            </select>
          </label>
        )
      case 'button':
        return (
          <button
            key={id}
            disabled={disabled || !onAction}
            onClick={() => onAction?.(node)}
          >
            {str(p.label) || 'Run action'}
          </button>
        )
      case 'table': {
        return (
          <InterfaceTable
            key={id}
            node={node}
            state={result.state}
            disabled={disabled}
            onStateChange={onStateChange}
          />
        )
      }
      case 'chart': {
        const data = (Array.isArray(p.data) ? p.data : [])
          .filter(object)
          .slice(0, 100)
        const max = Math.max(
          1,
          ...data.map((r) => Math.abs(Number(r[str(p.yKey)]) || 0)),
        )
        return (
          <figure key={id} className="cms-interface-card">
            <figcaption>{str(p.title)}</figcaption>
            <div role="img" aria-label={str(p.title) || 'Bar chart'}>
              {data.map((row, i) => (
                <div key={i} className="cms-interface-bar-row">
                  <span>{str(row[str(p.xKey)])}</span>
                  <div
                    className="cms-interface-bar"
                    style={{
                      width: `${Math.min(100, (Math.abs(Number(row[str(p.yKey)]) || 0) / max) * 100)}%`,
                    }}
                  />
                  <span>{str(row[str(p.yKey)])}</span>
                </div>
              ))}
            </div>
          </figure>
        )
      }
    }
  }
  return <div className="cms-interface">{result.rootIds.map(renderNode)}</div>
}

function InterfaceTable({
  node,
  state,
  disabled,
  onStateChange,
}: {
  node: InterfaceNode
  state: InterfaceState
  disabled: boolean
  onStateChange?: Props['onStateChange']
}) {
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState({ key: '', descending: false })
  const p = node.props
  const columns = (Array.isArray(p.columns) ? p.columns : []).filter(object)
  const rows = (Array.isArray(p.rows) ? p.rows : []).filter(object)
  const pageSize = Math.min(100, Math.max(1, Number(p.pageSize) || 20))
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const currentPage = Math.min(page, pages)
  const sorted = [...rows].sort((a, b) => {
    if (!sort.key) return 0
    const left = a[sort.key],
      right = b[sort.key]
    const compared =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : str(left).localeCompare(str(right))
    return sort.descending ? -compared : compared
  })
  return (
    <div className="cms-interface-table">
      <table>
        <caption>{str(p.title)}</caption>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th
                key={i}
                scope="col"
                aria-sort={
                  sort.key === str(c.key)
                    ? sort.descending
                      ? 'descending'
                      : 'ascending'
                    : 'none'
                }
              >
                <button
                  onClick={() =>
                    setSort({
                      key: str(c.key),
                      descending: sort.key === str(c.key) && !sort.descending,
                    })
                  }
                >
                  {str(c.label)}
                </button>
              </th>
            ))}
            {p.selectionKey && <th scope="col">Open</th>}
          </tr>
        </thead>
        <tbody>
          {sorted
            .slice((currentPage - 1) * pageSize, currentPage * pageSize)
            .map((row, i) => (
              <tr key={str(row.id) || i}>
                {columns.map((c, j) => (
                  <td key={j}>{str(row[str(c.key)])}</td>
                ))}
                {p.selectionKey && (
                  <td>
                    <button
                      disabled={disabled || !onStateChange}
                      onClick={() =>
                        onStateChange?.({
                          ...state,
                          [str(p.selectionKey)]: row.id ?? '',
                        })
                      }
                    >
                      View {str(row[str(columns[0]?.key)]) || `row ${i + 1}`}
                    </button>
                  </td>
                )}
              </tr>
            ))}
        </tbody>
      </table>
      {!rows.length && <p>{str(p.emptyMessage) || 'No matching records.'}</p>}
      {pages > 1 && (
        <div className="cms-interface-actions">
          <button
            disabled={currentPage <= 1}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous rows
          </button>
          <span>
            Page {currentPage} of {pages}
          </span>
          <button
            disabled={currentPage >= pages}
            onClick={() => setPage(currentPage + 1)}
          >
            Next rows
          </button>
        </div>
      )}
    </div>
  )
}

/** Reads and refreshes a persisted interface without invoking an AI model. */
export function InterfaceView({
  id,
  kind,
}: {
  id: string
  kind: 'page' | 'report'
}) {
  const [view, setView] = useState<{
    title: string
    mode: string
    revision: number
    result: InterfaceResult
  } | null>(null)
  const [state, setState] = useState<InterfaceState>({})
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [connected, setConnected] = useState(false)
  const viewRef = useRef(view)
  viewRef.current = view
  const dirty = useRef<Set<string> | 'full' | null>(null)
  const invalidation = useRef(0)
  const appliedState = useRef<string | null>(null)
  useEffect(() => {
    let active = true
    setBusy(true)
    const current = viewRef.current
    const affected = dirty.current
    const requestedVersion = invalidation.current
    const stateKey = JSON.stringify(state)
    const request =
      current?.mode === 'live' &&
      affected instanceof Set &&
      affected.size &&
      appliedState.current === stateKey
        ? refreshInterfaceComponents({
            data: {
              id,
              kind,
              state,
              expectedRevision: current.revision,
              componentIds: [...affected],
            },
          })
        : readInterface({ data: { id, kind, state } }).then((value) => ({
            ...value,
            partial: false,
          }))
    request
      .then((value) => {
        if (active) {
          if (value.partial && current) {
            const patches = new Map(value.result.nodes.map((n) => [n.id, n]))
            setView({
              ...value,
              result: {
                ...value.result,
                nodes: current.result.nodes.map((n) => patches.get(n.id) ?? n),
                subscriptions: {
                  ...current.result.subscriptions,
                  ...value.result.subscriptions,
                },
              },
            })
          } else setView(value)
          if (invalidation.current === requestedVersion) dirty.current = null
          appliedState.current = stateKey
          setError('')
        }
      })
      .catch((e) => {
        if (active) {
          setError(e instanceof Error ? e.message : 'Unable to load interface.')
          setView(null)
        }
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [id, kind, state, refresh])
  useEffect(() => {
    if (!view) return
    const stream = new EventSource('/api/cms/v1/events')
    let flush: ReturnType<typeof setTimeout> | undefined
    const queue = () => {
      invalidation.current++
      setBusy(true)
      if (flush) return
      flush = setTimeout(() => {
        flush = undefined
        setRefresh((v) => v + 1)
      }, 100)
    }
    stream.addEventListener('connected', () => {
      setConnected(true)
      dirty.current = 'full'
      queue()
    })
    stream.onerror = () => setConnected(false)
    stream.onmessage = (frame) => {
      try {
        const event = JSON.parse(frame.data)
        if (
          typeof event.collection !== 'string' ||
          typeof event.id !== 'string'
        )
          return
        if (event.collection === getCmsConfig().interfaces?.collection) {
          if (event.id === id) {
            dirty.current = 'full'
            queue()
          }
          return
        }
        if (viewRef.current?.mode !== 'live') return
        const affected = Object.entries(
          viewRef.current.result.subscriptions ?? {},
        )
          .filter(([, collections]) => collections.includes(event.collection))
          .map(([componentId]) => componentId)
        if (!affected.length) return
        if (dirty.current !== 'full') {
          const pending = dirty.current ?? new Set<string>()
          affected.forEach((componentId) => pending.add(componentId))
          dirty.current = pending
        }
        queue()
      } catch {
        /* Ignore malformed transport frames; reconnect/fallback reads recover. */
      }
    }
    return () => {
      stream.close()
      if (flush) clearTimeout(flush)
      setConnected(false)
    }
  }, [id, kind, view?.mode, JSON.stringify(view?.result.subscriptions ?? {})])
  useEffect(() => {
    if (!view) return
    // Also recovers missed events, authorization changes and unavailable SSE.
    const timer = setInterval(() => {
      dirty.current = 'full'
      invalidation.current++
      setRefresh((v) => v + 1)
    }, 30000)
    return () => clearInterval(timer)
  }, [view?.mode])
  async function action(node: InterfaceNode) {
    if (!view) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await dispatchInterfaceEvent({
        data: {
          id,
          kind,
          componentId: node.id,
          state: view.result.state,
          event: {},
          expectedRevision: view.revision,
        },
      })
      setState(response.result.state)
      setMessage(response.message ?? '')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {view ? (
        <>
          <h1>{view.title}</h1>
          <p>
            {view.mode === 'snapshot'
              ? `Saved snapshot · ${view.result.generatedAt}`
              : connected
                ? 'Live data · connected to updates'
                : 'Live data · reconnecting to updates'}
          </p>
          {view.mode === 'live' && (
            <button
              disabled={busy}
              onClick={() => {
                dirty.current = 'full'
                invalidation.current++
                setRefresh((v) => v + 1)
              }}
            >
              Refresh data
            </button>
          )}
          <InterfaceRenderer
            result={view.result}
            disabled={busy || view.mode === 'snapshot'}
            onStateChange={setState}
            onAction={(node) => void action(node)}
          />
        </>
      ) : (
        !error && <p role="status">Loading interface…</p>
      )}
    </div>
  )
}
