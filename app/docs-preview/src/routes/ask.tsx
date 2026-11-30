/**
 * `/ask` — a read-only, cited chat over the ingested docs. Calls the `ask`
 * agent (toolset: 'read'), so it can search and read pages but never write.
 * The answer is rendered as Markdown; the pages it cited (`/docs/<slug>`
 * links) are surfaced as source chips so every answer is traceable.
 *
 * With no AI key configured the chat is disabled with a pointer to
 * /ai-settings — search and preview still work without a key.
 */
import { createFileRoute, Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { useCmsAi } from '@tanstack/cms-ui-react'
import { agentChat } from '@tanstack/cms-api/start'
import { Page } from '../components/shell'
import { DocsMarkdown } from '../components/docs-markdown'

export const Route = createFileRoute('/ask')({
  component: AskPage,
})

interface Turn {
  role: 'user' | 'assistant'
  content: string
  sources?: Array<string>
}

const SAMPLES = [
  'What is this library for, in one paragraph?',
  'How do I get started?',
  'What are the main guides, and what does each cover?',
]

/** Distinct `/docs/<slug>` links the answer cited, for the source chips. */
function citedSlugs(markdown: string): Array<string> {
  const out = new Set<string>()
  const re = /\/docs\/([A-Za-z0-9/_-]+)/g
  let m
  while ((m = re.exec(markdown))) out.add(m[1].replace(/[.,)]+$/, ''))
  return [...out]
}

function AskPage() {
  const ai = useCmsAi()
  const [turns, setTurns] = useState<Array<Turn>>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  async function ask(question: string) {
    const q = question.trim()
    if (!q || busy) return
    setError(null)
    setText('')
    const history: Array<Turn> = [...turns, { role: 'user', content: q }]
    setTurns(history)
    setBusy(true)
    try {
      const res = await agentChat({
        data: {
          agent: 'ask',
          includeToolResults: true,
          messages: history.map((t) => ({ role: t.role, content: t.content })),
        },
      })
      setTurns([
        ...history,
        {
          role: 'assistant',
          content: res.reply,
          sources: citedSlugs(res.reply),
        },
      ])
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'The agent could not answer.',
      )
    } finally {
      setBusy(false)
      requestAnimationFrame(() =>
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }),
      )
    }
  }

  if (!ai.text) {
    return (
      <Page title="Ask the docs" intro="A read-only AI chat over the corpus.">
        <div className="max-w-[46rem] rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">
          The AI chat needs an Anthropic key. Set one in{' '}
          <Link to="/ai-settings" className="font-medium underline">
            AI settings
          </Link>{' '}
          (or the <code>ANTHROPIC_API_KEY</code> environment variable). Search
          and preview work without it.
        </div>
      </Page>
    )
  }

  return (
    <Page
      title="Ask the docs"
      intro="Answers come only from the ingested docs, and cite the pages they used."
    >
      <div ref={scrollRef} className="max-h-[60vh] space-y-5 overflow-y-auto">
        {turns.length === 0 ? (
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => ask(s)}
                className="rounded-full border border-[var(--cms-border,#e6e8eb)] px-3 py-1.5 text-sm text-[var(--cms-muted,#6b7280)] hover:border-[var(--cms-accent,#3b5bff)]"
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}

        {turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="text-right">
              <span className="inline-block rounded-2xl bg-[var(--cms-accent-soft,#eef2ff)] px-4 py-2 text-sm text-[var(--cms-heading,#1c2024)]">
                {t.content}
              </span>
            </div>
          ) : (
            <div key={i} className="max-w-[46rem]">
              <article className="prose prose-sm styled-markdown max-w-none">
                <DocsMarkdown>{t.content}</DocsMarkdown>
              </article>
              {t.sources && t.sources.length ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[var(--cms-muted,#6b7280)]">
                    Sources:
                  </span>
                  {t.sources.map((slug) => (
                    <Link
                      key={slug}
                      to="/docs/$"
                      params={{ _splat: slug }}
                      className="rounded-full border border-[var(--cms-border,#e6e8eb)] px-2.5 py-0.5 text-[var(--cms-accent,#3b5bff)]"
                    >
                      /{slug}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ),
        )}

        {busy ? (
          <div className="text-sm text-[var(--cms-muted,#6b7280)]">
            Thinking…
          </div>
        ) : null}
        {error ? (
          <div className="max-w-[46rem] rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        ) : null}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          ask(text)
        }}
        className="mt-6 flex max-w-[46rem] gap-2"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask a question about the docs…"
          disabled={busy}
          className="flex-1 rounded-md border border-[var(--cms-border,#e6e8eb)] px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className="rounded-md bg-[var(--cms-accent,#3b5bff)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Ask
        </button>
      </form>
    </Page>
  )
}
