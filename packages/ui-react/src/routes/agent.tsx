import { useRef, useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { adminPath } from '@tanstack/cms-core'
import { agentChat } from '@tanstack/cms-api/start'
import { AdminShell } from '../components/admin-shell'
import { useCmsAuth } from '../lib/auth'

export const Route = createFileRoute('/agent')({ component: AgentPage })

interface Msg {
  role: 'user' | 'assistant'
  content: string
}

const SUGGESTIONS = [
  'Write a blog post announcing our new SQLite-backed self-hosting mode.',
  'Create an FAQ page covering install, backups, and Tailscale remote access.',
  'Draft a short "pricing" page: metered AI credits, no per-seat fees.',
]

function AgentPage() {
  const { ai } = useCmsAuth()
  const hasTextAi = Boolean(ai?.text)

  const [messages, setMessages] = useState<Array<Msg>>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [staged, setStaged] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  async function send(text: string) {
    const content = text.trim()
    if (!content || busy) return
    setError(null)
    setInput('')
    const next: Array<Msg> = [...messages, { role: 'user', content }]
    setMessages(next)
    setBusy(true)
    try {
      const { reply } = await agentChat({ data: { messages: next } })
      setMessages([...next, { role: 'assistant', content: reply }])
      setStaged(true)
      requestAnimationFrame(() =>
        endRef.current?.scrollIntoView({ behavior: 'smooth' }),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The agent failed.')
      setMessages(next)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AdminShell>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Content agent</h2>
            <p className="text-sm text-neutral-500">
              Ask it to create or edit content. Every write is staged to the{' '}
              <Link
                to={adminPath('/review')}
                className="text-indigo-600 underline"
              >
                review queue
              </Link>{' '}
              for your approval — nothing publishes on its own.
            </p>
          </div>
          {staged && (
            <Link
              to={adminPath('/review')}
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
            >
              Review changes →
            </Link>
          )}
        </div>

        {!hasTextAi ? (
          <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 text-xl">
              🤖
            </div>
            <h3 className="text-base font-semibold text-neutral-900">
              AI Content Agent Not Configured
            </h3>
            <p className="mx-auto mt-2 max-w-lg text-sm text-neutral-600">
              To use the conversational content agent, pass a{' '}
              <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-mono text-neutral-800">
                @tanstack/ai
              </code>{' '}
              text adapter as{' '}
              <code className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-mono text-neutral-800">
                ai.textAdapter
              </code>{' '}
              in your CMS config.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link
                to={adminPath('/content')}
                className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
              >
                Go to Content Manager
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="min-h-[18rem] space-y-4 rounded-lg border border-neutral-200 bg-white p-4">
              {messages.length === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-neutral-500">Try one of these:</p>
                  <div className="flex flex-col gap-2">
                    {SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        onClick={() => void send(s)}
                        className="rounded-md border border-neutral-200 px-3 py-2 text-left text-sm hover:bg-neutral-50"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={
                    m.role === 'user'
                      ? 'flex justify-end'
                      : 'flex justify-start'
                  }
                >
                  <div
                    className={
                      m.role === 'user'
                        ? 'max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-neutral-900 px-4 py-2 text-sm text-white'
                        : 'max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-neutral-100 px-4 py-2 text-sm'
                    }
                  >
                    {m.content}
                  </div>
                </div>
              ))}
              {busy && (
                <div className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-sm bg-neutral-100 px-4 py-2 text-sm text-neutral-500">
                    Working…
                  </div>
                </div>
              )}
              <div ref={endRef} />
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <form
              onSubmit={(e) => {
                e.preventDefault()
                void send(input)
              }}
              className="flex gap-2"
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask the content agent to create or edit something…"
                className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={busy || input.trim() === ''}
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                Send
              </button>
            </form>
          </>
        )}
      </div>
    </AdminShell>
  )
}
