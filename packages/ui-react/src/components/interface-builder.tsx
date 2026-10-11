import { useEffect, useState } from 'react'
import {
  listInterfaces,
  getInterfaceEditor,
  generateInterface,
  previewInterface,
  submitInterface,
  previewInterfaceEvent,
  getInterfaceScheduleStatus,
  setInterfaceSchedulePaused,
  refreshInterfaceSnapshot,
} from '@tanstack/cms-api/start'
import {
  getCmsConfig,
  interfaceDefinitionSchema,
  interfaceScheduleSchema,
} from '@tanstack/cms-core'
import type { InterfaceScheduleStatus } from '@tanstack/cms-core/server'
import type { InterfaceDefinition, InterfaceResult } from '@tanstack/cms-core'
import { useCmsAuth } from '../lib/auth'
import { InterfaceRenderer } from './interface-renderer'

const blank: InterfaceDefinition = {
  version: 1,
  initialState: {},
  rootIds: ['welcome'],
  nodes: [
    {
      id: 'welcome',
      type: 'markdown',
      props: { content: 'Describe the page or report you want to create.' },
      children: [],
    },
  ],
}
interface Saved {
  id: string
  title: string
  kind: string
  mode: string
  published: boolean
  revision: number
}
export function InterfaceBuilder() {
  const auth = useCmsAuth()
  const [saved, setSaved] = useState<Array<Saved>>([])
  const [id, setId] = useState('')
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<'page' | 'report'>('page')
  const [mode, setMode] = useState<'live' | 'snapshot'>('live')
  const [revision, setRevision] = useState(0)
  const [pendingVersion, setPendingVersion] = useState(0)
  const [editing, setEditing] = useState(false)
  const [definition, setDefinition] = useState(JSON.stringify(blank, null, 2))
  const [prompt, setPrompt] = useState('')
  const [result, setResult] = useState<InterfaceResult | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [locked, setLocked] = useState(false)
  const [collection, setCollection] = useState('')
  const [scheduleEnabled, setScheduleEnabled] = useState(false)
  const [cron, setCron] = useState('0 9 * * MON')
  const [scheduleStatus, setScheduleStatus] =
    useState<InterfaceScheduleStatus | null>(null)
  async function reload() {
    setSaved(await listInterfaces({ data: {} }))
  }
  useEffect(() => {
    reload()
      .catch((e) =>
        setError(e instanceof Error ? e.message : 'Unable to load interfaces.'),
      )
      .finally(() => setBusy(false))
  }, [])
  async function work(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to complete action.')
    } finally {
      setBusy(false)
    }
  }
  function start(next: 'page' | 'report') {
    setEditing(true)
    setLocked(false)
    setKind(next)
    setMode('live')
    setId('')
    setTitle('')
    setRevision(0)
    setPendingVersion(0)
    setDefinition(JSON.stringify(blank, null, 2))
    setResult(null)
    setMessage('')
    setError('')
    setPrompt('')
    setScheduleEnabled(false)
    setScheduleStatus(null)
    setCron('0 9 * * MON')
  }
  const parsed = () => interfaceDefinitionSchema.parse(JSON.parse(definition))
  function starter() {
    const c = getCmsConfig().collections[collection]
    if (!c) return
    const columns = c.fields
      .filter(
        (f) =>
          f.name !== 'published' &&
          ![
            'json',
            'group',
            'array',
            'blocks',
            'markdown',
            'textarea',
          ].includes(f.type),
      )
      .slice(0, 6)
      .map((f) => ({ key: f.name, label: f.label }))
    const next: InterfaceDefinition = {
      version: 1,
      initialState: { search: '', selected: '' },
      rootIds: ['layout'],
      nodes: [
        {
          id: 'layout',
          type: 'stack',
          props: {},
          children: ['search', 'count', 'records', 'details'],
        },
        {
          id: 'search',
          type: 'input',
          props: { label: 'Search records', stateKey: 'search' },
          children: [],
        },
        {
          id: 'count',
          type: 'metric',
          props: { label: `${c.label} total` },
          children: [],
          dataSource: `const data = await cms_query({collection:${JSON.stringify(collection)},limit:1}); return {value:data.total};`,
        },
        {
          id: 'records',
          type: 'table',
          props: { title: c.label, columns, selectionKey: 'selected' },
          children: [],
          dataSource: `const data = await cms_query({collection:${JSON.stringify(collection)},limit:100}); return {rows:data.items.filter(row => !state.search || JSON.stringify(row).toLowerCase().includes(String(state.search).toLowerCase()))};`,
        },
        {
          id: 'details',
          type: 'markdown',
          props: {},
          children: [],
          dataSource: `const data = await cms_query({collection:${JSON.stringify(collection)},limit:100}); const row = data.items.find(row => row.id === state.selected); return {content:row ? '# ' + row[${JSON.stringify(c.titleField)}] + '\\n\\n' + (row.instructions || row.body || '\\x60\\x60\\x60json\\n' + JSON.stringify(row,null,2) + '\\n\\x60\\x60\\x60') : 'Select a record to see its details.'};`,
        },
      ],
    }
    for (const field of c.fields
      .filter((f) => f.type === 'array')
      .slice(0, 2)) {
      const nodeId = `items-${field.name}`
      const itemColumns = (field.fields ?? [])
        .filter((f) => !['json', 'group', 'array', 'blocks'].includes(f.type))
        .map((f) => ({ key: f.name, label: f.label }))
      next.nodes[0].children.push(nodeId)
      next.nodes.push({
        id: nodeId,
        type: 'table',
        props: {
          title: field.label,
          columns: itemColumns,
          emptyMessage: `Select a record to see ${field.label.toLowerCase()}.`,
        },
        children: [],
        dataSource: `const data = await cms_query({collection:${JSON.stringify(collection)},limit:100}); const row = data.items.find(row => row.id === state.selected); return {rows:row?.[${JSON.stringify(field.name)}] || []};`,
      })
    }
    setDefinition(JSON.stringify(next, null, 2))
    setResult(null)
  }
  return (
    <div className="cms-interface-builder">
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <div className="cms-interface-stack">
        {saved.map((item) => (
          <div key={item.id} className="cms-interface-card">
            <strong>{item.title}</strong> · {item.kind} · {item.mode} ·{' '}
            {item.published ? 'Published' : 'Draft'}{' '}
            {item.published && (
              <a href={`/${item.kind === 'report' ? 'r' : 'p'}/${item.id}`}>
                Open {item.title}
              </a>
            )}
            {auth.isAdmin && (
              <button
                disabled={busy}
                onClick={() =>
                  void work(async () => {
                    const found = await getInterfaceEditor({
                      data: { id: item.id },
                    })
                    setId(found.id)
                    setTitle(found.title)
                    setKind(found.kind)
                    setMode(found.mode)
                    setDefinition(JSON.stringify(found.definition, null, 2))
                    setRevision(found.revision)
                    setPendingVersion(found.pendingVersion)
                    setEditing(true)
                    setLocked(true)
                    setResult(null)
                    const schedule = interfaceScheduleSchema.safeParse(
                      found.schedule,
                    )
                    setScheduleEnabled(schedule.success)
                    setCron(
                      schedule.success ? schedule.data.cron : '0 9 * * MON',
                    )
                    setScheduleStatus(
                      found.revision > 0
                        ? (
                            await getInterfaceScheduleStatus({
                              data: { id: item.id },
                            })
                          ).status
                        : null,
                    )
                  })
                }
              >
                Edit {item.title}
              </button>
            )}
          </div>
        ))}
      </div>
      {auth.isAdmin && (
        <>
          <div className="cms-interface-actions">
            <button disabled={busy} onClick={() => start('page')}>
              New page
            </button>
            <button disabled={busy} onClick={() => start('report')}>
              New report
            </button>
          </div>
          {editing && (
            <div className="cms-interface-editor">
              <section aria-label="Interface editor">
                <fieldset disabled={busy}>
                  <label className="cms-interface-control">
                    Title
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <label className="cms-interface-control">
                    URL name
                    <input
                      value={id}
                      disabled={locked}
                      onChange={(e) => setId(e.target.value)}
                      placeholder="recipe-book"
                    />
                  </label>
                  <p>
                    Address: /{kind === 'report' ? 'r' : 'p'}/
                    {id || 'your-name'}
                  </p>
                  {kind === 'report' && (
                    <label className="cms-interface-control">
                      Report data
                      <select
                        value={mode}
                        onChange={(e) => {
                          setMode(e.target.value as 'live' | 'snapshot')
                          if (e.target.value === 'live')
                            setScheduleEnabled(false)
                        }}
                      >
                        <option value="live">Live data</option>
                        <option value="snapshot">Saved snapshot</option>
                      </select>
                    </label>
                  )}
                  {kind === 'report' && mode === 'snapshot' && (
                    <section aria-label="Snapshot schedule">
                      <label>
                        <input
                          type="checkbox"
                          checked={scheduleEnabled}
                          disabled={!getCmsConfig().interfaces?.scheduleSession}
                          onChange={(e) => setScheduleEnabled(e.target.checked)}
                        />{' '}
                        Schedule snapshot refreshes
                      </label>
                      {scheduleEnabled && (
                        <>
                          <label className="cms-interface-control">
                            Schedule frequency
                            <select
                              value={
                                [
                                  '0 * * * *',
                                  '0 9 * * *',
                                  '0 9 * * MON',
                                ].includes(cron)
                                  ? cron
                                  : 'custom'
                              }
                              onChange={(e) => {
                                if (e.target.value === 'custom')
                                  setCron('0 9 1 * *')
                                else setCron(e.target.value)
                              }}
                            >
                              <option value="0 * * * *">Hourly</option>
                              <option value="0 9 * * *">
                                Daily at 09:00 UTC
                              </option>
                              <option value="0 9 * * MON">
                                Monday at 09:00 UTC
                              </option>
                              <option value="custom">Custom</option>
                            </select>
                          </label>
                          <label className="cms-interface-control">
                            Cron expression (UTC)
                            <input
                              value={cron}
                              onChange={(e) => setCron(e.target.value)}
                            />
                          </label>
                          <p>
                            After approval, each scheduled run publishes a new
                            snapshot revision automatically using this approved
                            definition and your current access. No model calls.
                          </p>
                        </>
                      )}
                      {scheduleStatus && (
                        <div role="status">
                          <p>
                            {scheduleStatus.paused
                              ? 'Schedule paused'
                              : `Next run: ${scheduleStatus.nextRunAt}`}
                          </p>
                          {scheduleStatus.lastRunAt && (
                            <p>
                              Last run: {scheduleStatus.lastRunAt} · revision{' '}
                              {scheduleStatus.lastRevision}
                            </p>
                          )}
                          {scheduleStatus.lastError && (
                            <p>{scheduleStatus.lastError}</p>
                          )}
                        </div>
                      )}
                      {revision > 0 && (
                        <div className="cms-interface-actions">
                          <button
                            onClick={() =>
                              void work(async () => {
                                await refreshInterfaceSnapshot({ data: { id } })
                                const found = await getInterfaceEditor({
                                  data: { id },
                                })
                                setRevision(found.revision)
                                setScheduleStatus(
                                  (
                                    await getInterfaceScheduleStatus({
                                      data: { id },
                                    })
                                  ).status,
                                )
                                setMessage('Approved snapshot refreshed.')
                                await reload()
                              })
                            }
                          >
                            Run approved snapshot now
                          </button>
                          {scheduleStatus && (
                            <button
                              onClick={() =>
                                void work(async () => {
                                  setScheduleStatus(
                                    await setInterfaceSchedulePaused({
                                      data: {
                                        id,
                                        paused: !scheduleStatus.paused,
                                        expectedRevision: revision,
                                      },
                                    }),
                                  )
                                })
                              }
                            >
                              {scheduleStatus.paused
                                ? 'Resume schedule'
                                : 'Pause schedule'}
                            </button>
                          )}
                          <button
                            onClick={() =>
                              void work(async () =>
                                setScheduleStatus(
                                  (
                                    await getInterfaceScheduleStatus({
                                      data: { id },
                                    })
                                  ).status,
                                ),
                              )
                            }
                          >
                            Refresh schedule status
                          </button>
                        </div>
                      )}
                    </section>
                  )}
                  <label className="cms-interface-control">
                    Start from collection
                    <select
                      value={collection}
                      onChange={(e) => setCollection(e.target.value)}
                    >
                      <option value="">Choose a collection</option>
                      {Object.values(getCmsConfig().collections)
                        .filter(
                          (c) =>
                            !['interfaces', 'shop', 'reports', 'page'].includes(
                              c.name,
                            ),
                        )
                        .map((c) => (
                          <option key={c.name} value={c.name}>
                            {c.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button disabled={!collection} onClick={starter}>
                    Use collection template
                  </button>
                  {auth.ai?.text ? (
                    <>
                      <label className="cms-interface-control">
                        Describe your interface
                        <textarea
                          value={prompt}
                          onChange={(e) => setPrompt(e.target.value)}
                          placeholder="Create a recipe browser with a category filter and instructions panel."
                        />
                      </label>
                      <button
                        disabled={!prompt.trim()}
                        onClick={() =>
                          void work(async () => {
                            const response = await generateInterface({
                              data: { prompt, definition: parsed() },
                            })
                            setDefinition(
                              JSON.stringify(response.definition, null, 2),
                            )
                            setResult(response.result)
                            setMessage(response.reply)
                            setPrompt('')
                          })
                        }
                      >
                        Build with AI
                      </button>
                    </>
                  ) : (
                    <p>
                      A text model enables conversational creation. Collection
                      templates and the definition editor work without an AI
                      key.
                    </p>
                  )}
                  <details>
                    <summary>Interface definition and saved code</summary>
                    <label className="cms-interface-control">
                      Definition JSON
                      <textarea
                        className="cms-interface-code"
                        rows={18}
                        value={definition}
                        onChange={(e) => {
                          setDefinition(e.target.value)
                          setResult(null)
                        }}
                      />
                    </label>
                  </details>
                  <div className="cms-interface-actions">
                    <button
                      onClick={() =>
                        void work(async () => {
                          setResult(
                            await previewInterface({
                              data: { definition: parsed(), state: {} },
                            }),
                          )
                        })
                      }
                    >
                      Preview interface
                    </button>
                    <button
                      disabled={!title.trim() || !id.trim()}
                      onClick={() =>
                        void work(async () => {
                          const response = await submitInterface({
                            data: {
                              id,
                              title,
                              kind,
                              mode,
                              definition: parsed(),
                              expectedRevision: revision,
                              expectedPendingVersion: pendingVersion,
                              schedule:
                                scheduleEnabled && mode === 'snapshot'
                                  ? { cron }
                                  : null,
                            },
                          })
                          setPendingVersion(response.pendingVersion)
                          setLocked(true)
                          setResult(response.result)
                          setMessage(
                            'Submitted for review. Approve in Review to publish.',
                          )
                          await reload()
                        })
                      }
                    >
                      Submit for review
                    </button>
                  </div>
                  <a href="/review">Review changes</a>
                  {revision > 0 && (
                    <p>
                      <a
                        href={`/edit/${getCmsConfig().interfaces?.collection}/${id}`}
                      >
                        Content editor and revision history
                      </a>
                    </p>
                  )}
                </fieldset>
              </section>
              <section aria-label="Interface preview">
                <h2>Preview</h2>
                {result ? (
                  <InterfaceRenderer
                    result={result}
                    disabled={busy}
                    onStateChange={(state) =>
                      void work(async () => {
                        setResult(
                          await previewInterface({
                            data: { definition: parsed(), state },
                          }),
                        )
                      })
                    }
                    onAction={(node) =>
                      void work(async () => {
                        const response = await previewInterfaceEvent({
                          data: {
                            definition: parsed(),
                            componentId: node.id,
                            state: result.state,
                            event: {},
                          },
                        })
                        setResult(response.result)
                        setMessage(
                          response.message ??
                            'Preview action completed; content changes were not saved.',
                        )
                      })
                    }
                  />
                ) : (
                  <p>Build or preview your interface to see it here.</p>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  )
}
