import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { CmsToolResult } from '@tanstack/cms-core'
import { adminPath, getCmsConfig } from '@tanstack/cms-core'
import { agentChat, approveChange } from '@tanstack/cms-api/start'
import { useCmsAuth } from '../lib/auth'
import { adminT } from '../lib/i18n'
import { Markdown } from '../lib/markdown'

export interface AgentChatControls {
  appendMessage: (content: string) => void
}
export interface AgentChatProps {
  suggestions?: Array<string>
  renderToolResult?: (
    tool: CmsToolResult,
    controls: AgentChatControls,
  ) => ReactNode
}
interface Message {
  role: 'user' | 'assistant'
  content: string
  tools?: Array<CmsToolResult>
}
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
const display = (value: unknown) => {
  try {
    return typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
  } catch {
    return ''
  }
}

/** Shared customer chat: every displayed result comes from an authorized CMS tool. */
export function AgentChat({
  suggestions = [
    adminT('chat.suggestion.collections'),
    adminT('chat.suggestion.records'),
    adminT('chat.suggestion.add'),
  ],
  renderToolResult,
}: AgentChatProps) {
  const auth = useCmsAuth()
  const [messages, setMessages] = useState<Array<Message>>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hydrated, setHydrated] = useState(false)
  const request = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  const identity = JSON.stringify([
    auth.user?.id,
    auth.role,
    auth.scope,
    auth.permissions,
  ])
  useEffect(() => {
    request.current++
    setMessages([])
    setError('')
    setBusy(false)
    setHydrated(true)
  }, [identity])
  useEffect(() => {
    end.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [messages, busy])
  const allowed = auth.permissions.includes('agent.use')
  async function send(text: string) {
    const content = text.trim()
    if (!content || busy || !allowed || !auth.ai?.text) return
    const turn = ++request.current
    const next: Array<Message> = [...messages, { role: 'user', content }]
    setMessages(next)
    setInput('')
    setBusy(true)
    setError('')
    try {
      const response = await agentChat({
        data: {
          messages: next.slice(-40).map((message) => ({
            role: message.role,
            content: message.content.slice(0, 8000),
          })),
          includeToolResults: true,
        },
      })
      if (turn !== request.current) return
      setMessages([
        ...next,
        {
          role: 'assistant',
          content: response.reply,
          tools: response.toolResults,
        },
      ])
    } catch (failure) {
      if (turn === request.current)
        setError(
          failure instanceof Error ? failure.message : adminT('chat.failed'),
        )
    } finally {
      if (turn === request.current) setBusy(false)
    }
  }
  const controls: AgentChatControls = {
    appendMessage: (content) =>
      setMessages((current) => [...current, { role: 'assistant', content }]),
  }
  if (!allowed)
    return (
      <section className="cms-agent-chat">
        <p>{adminT('chat.noPermission')}</p>
      </section>
    )
  if (!auth.ai?.text)
    return (
      <section className="cms-agent-chat">
        <h2>{adminT('chat.notConfigured')}</h2>
        <p>{adminT('chat.configure')}</p>
      </section>
    )
  return (
    <section className="cms-agent-chat" aria-label={adminT('chat.region')}>
      <header>
        <div>
          <h2>{adminT('chat.title')}</h2>
          <p>{adminT('chat.intro')}</p>
        </div>
        <button
          disabled={busy || !hydrated}
          onClick={() => {
            request.current++
            setMessages([])
            setInput('')
            setError('')
          }}
        >
          {adminT('chat.new')}
        </button>
      </header>
      <div
        className="cms-chat-messages"
        role="log"
        aria-live="polite"
        aria-label={adminT('chat.log')}
      >
        {!messages.length && (
          <div className="cms-chat-suggestions">
            <p>{adminT('chat.try')}</p>
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                disabled={!hydrated}
                onClick={() => void send(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}
        {messages.map((message, index) => (
          <article
            key={index}
            className={`cms-chat-message cms-chat-${message.role}`}
          >
            <strong>
              {message.role === 'user'
                ? adminT('chat.you')
                : adminT('chat.assistant')}
            </strong>
            <Markdown>{message.content}</Markdown>
            {message.tools?.map((tool, toolIndex) => (
              <div key={toolIndex}>
                {renderToolResult?.(tool, controls) ?? (
                  <ToolResult tool={tool} controls={controls} />
                )}
              </div>
            ))}
          </article>
        ))}
        {busy && <p role="status">{adminT('chat.working')}</p>}
        <div ref={end} />
      </div>
      {error && <p role="alert">{error}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void send(input)
        }}
      >
        <label>
          {adminT('chat.message')}
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            maxLength={8000}
            rows={3}
            disabled={!hydrated || busy}
            placeholder={adminT('chat.placeholder')}
          />
        </label>
        <button disabled={!hydrated || busy || !input.trim()}>
          {adminT('chat.send')}
        </button>
      </form>
    </section>
  )
}

function ToolResult({
  tool,
  controls,
}: {
  tool: CmsToolResult
  controls: AgentChatControls
}) {
  const auth = useCmsAuth()
  const result = object(tool.result)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rawRows = Array.isArray(result?.items) ? result.items : []
  const rows: Array<Record<string, unknown>> = rawRows
    .slice(0, 20)
    .flatMap((item) => {
      const entry = object(item)
      if (!entry) return []
      return [
        {
          ...(object(entry.doc) ?? entry),
          ...(entry.id ? { id: entry.id } : {}),
        },
      ]
    })
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
    .filter((key) => !key.startsWith('_') && key !== 'published')
    .slice(0, 6)
  const proposed =
    result?.staged === true && typeof result.pendingId === 'string'
  const preview = object(result?.resultingDocument)
  const collection =
    typeof result?.collection === 'string' ? result.collection : ''
  const title = getCmsConfig().collections[collection]?.label ?? collection
  async function approve() {
    if (
      !result ||
      typeof result.pendingId !== 'string' ||
      !Number.isSafeInteger(result.pendingVersion)
    )
      return
    setBusy(true)
    setError('')
    try {
      await approveChange({
        data: {
          id: String(result.pendingId),
          expectedVersion: Number(result.pendingVersion),
        },
      })
      setApproved(true)
      controls.appendMessage(
        adminT('chat.approvedNotice', { collection, id: String(result.id) }),
      )
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : adminT('chat.approvalFailed'),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      className="cms-chat-tool"
      aria-label={
        proposed ? adminT('chat.recordProposal') : adminT('chat.toolResult')
      }
    >
      <strong>
        {tool.status === 'error'
          ? adminT('chat.attention')
          : proposed
            ? adminT('chat.proposed', {
                kind: String(result?.changeType ?? 'change'),
                collection: title,
                id: String(result?.id),
              })
            : tool.name === 'search_documents'
              ? adminT('chat.queryResults', {
                  total: Number(result?.total ?? rows.length),
                })
              : adminT('chat.completed')}
      </strong>
      {tool.status === 'error' && (
        <p>
          {String(object(result?.error)?.message ?? adminT('chat.toolFailed'))}
        </p>
      )}
      {!!rows.length && (
        <div className="cms-chat-table">
          <table>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((column) => (
                    <td key={column}>{display(row[column]).slice(0, 240)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rawRows.length > 20 && <p>{adminT('chat.limited')}</p>}
        </div>
      )}
      <details>
        <summary>
          {proposed
            ? adminT('chat.inspectRecord')
            : adminT('chat.inspectResult')}
        </summary>
        <pre>{display(preview ?? tool.result)}</pre>
      </details>
      {proposed && (
        <div>
          {approved ? (
            <p role="status">{adminT('chat.approved')}</p>
          ) : (
            <>
              {preview &&
                auth.permissions.includes('review.decide') &&
                Number.isSafeInteger(result?.pendingVersion) && (
                  <button disabled={busy} onClick={() => void approve()}>
                    {adminT('chat.approve')}
                  </button>
                )}{' '}
              <a href={adminPath('/review')}>{adminT('chat.review')}</a>
            </>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
