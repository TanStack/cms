import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { callOp } from '@tanstack/cms-api/start'
import { useCmsAuth } from '@tanstack/cms-ui-react'
import { BaseLayout, ReportView } from '../ui'
import { BaseChat } from '../chat'
import { DEMO_END_DATE } from '../seed'
import type { TrendsResult } from '../trends'
import type { onboardingInput } from '../operations'
import type { z } from 'zod'

type Step = z.infer<typeof onboardingInput>['step']
type Inspection = {
  reply: string
  schema: unknown
  filter: unknown
  report: unknown
}
type Report = { title: string; result: TrendsResult; query: unknown }
type WpEvacuationResult = {
  ok: boolean
  siteTitle: string
  collectionsCreated: Array<string>
  documentsImported: number
  redirectsCreated: number
  skillsInstalled: Array<string>
  stagedReviewCount: number
  humanReviewReportMarkdown: string
}
export const Route = createFileRoute('/agent')({ component: Agent })
function Agent() {
  const auth = useCmsAuth()
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])
  const [mode, setMode] = useState<'onboarding' | 'general'>(
    auth.ai?.text ? 'general' : 'onboarding',
  )
  const [step, setStep] = useState<Step>('intro'),
    [name, setName] = useState('Morning Cup'),
    [pairings, setPairings] = useState(true)
  const [inspection, setInspection] = useState<Inspection | null>(null),
    [complete, setComplete] = useState(false)
  const [wpOpen, setWpOpen] = useState(false),
    [wpUrl, setWpUrl] = useState(''),
    [wpWxr, setWpWxr] = useState(''),
    [wpResult, setWpResult] = useState<WpEvacuationResult | null>(null)
  const [messages, setMessages] = useState<
    Array<{ role: 'user' | 'assistant'; content: string }>
  >([])
  const [input, setInput] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [endDate, setEndDate] = useState(DEMO_END_DATE),
    [report, setReport] = useState<Report | null>(null),
    [staged, setStaged] = useState('')
  const storageKey = `base-onboarding:${auth.user?.id}`
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
      if (
        saved &&
        ['intro', 'template', 'pairings', 'preview'].includes(saved.step)
      ) {
        setStep(saved.step)
        setName(typeof saved.name === 'string' ? saved.name : 'Morning Cup')
        setPairings(saved.pairings !== false)
        setComplete(saved.complete === true)
      }
    } catch {
      /* Ignore unavailable storage or an old draft. */
    }
  }, [storageKey])
  useEffect(() => {
    let active = true
    void callOp({ data: { name: 'baseOnboardingTurn', input: { step } } })
      .then((result) => {
        if (active) setInspection(result as Inspection)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [step])
  function advance(next: Step, nextPairings = pairings) {
    setStep(next)
    setPairings(nextPairings)
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ step: next, name, pairings: nextPairings, complete }),
      )
    } catch {
      /* Optional session persistence. */
    }
  }
  async function work(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Unable to complete this action.',
      )
    } finally {
      setBusy(false)
    }
  }
  async function accept() {
    await callOp({
      data: {
        name: 'baseCompleteOnboarding',
        input: { name, pairingsEnabled: pairings },
      },
    })
    setComplete(true)
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ step: 'preview', name, pairings, complete: true }),
      )
    } catch {
      /* Optional session persistence. */
    }
  }
  async function send() {
    const text = input.trim()
    if (!text) return
    setInput('')
    const next = [...messages, { role: 'user' as const, content: text }]
    setMessages(next)
    const result = (await callOp({
      data: { name: 'baseOnboardingTurn', input: { step, message: text } },
    })) as Inspection
    setInspection(result)
    setMessages([...next, { role: 'assistant', content: result.reply }])
  }
  async function evacuateWp() {
    const result = (await callOp({
      data: {
        name: 'baseEvacuateWp',
        input: {
          url: wpUrl.trim() || undefined,
          wxr: wpWxr.trim() || undefined,
        },
      },
    })) as WpEvacuationResult
    setWpResult(result)
  }

  return (
    <BaseLayout>
      <h1>Your data assistant</h1>
      <p>
        Configure collections, propose records, and explore your data in
        conversation.
      </p>
      <div className="row">
        <button
          disabled={!hydrated}
          className={mode === 'onboarding' ? '' : 'secondary'}
          onClick={() => setMode('onboarding')}
        >
          Shop setup
        </button>
        <button
          disabled={!hydrated}
          className={mode === 'general' ? '' : 'secondary'}
          onClick={() => setMode('general')}
        >
          Chat
        </button>
      </div>
      {mode === 'onboarding' ? (
        <section className="card" aria-label="Shop setup">
          <div className="bubble">
            {inspection?.reply ?? 'What are you keeping track of?'}
          </div>
          {step === 'intro' && (
            <div className="row">
              <button disabled={!hydrated} onClick={() => advance('template')}>
                My coffee inventory and sales
              </button>
              <button
                disabled={!hydrated}
                className="secondary"
                onClick={() => setWpOpen((prev) => !prev)}
              >
                Evacuate from WordPress
              </button>
            </div>
          )}
          {wpOpen && (
            <div className="card" aria-label="WordPress evacuation">
              <h3>Evacuate from WordPress</h3>
              <p>
                Enter your WordPress site URL or upload a WXR XML export to
                migrate post types, ACF fields, media, 301 redirects, and
                Integration Skills.
              </p>
              <label>
                WordPress site URL
                <input
                  placeholder="https://legacy-agency-site.com"
                  value={wpUrl}
                  onChange={(e) => setWpUrl(e.target.value)}
                />
              </label>
              <label>
                WXR XML export
                <textarea
                  rows={4}
                  placeholder="Paste WXR XML export or upload below"
                  value={wpWxr}
                  onChange={(e) => setWpWxr(e.target.value)}
                />
              </label>
              <button
                disabled={
                  busy || !auth.isAdmin || (!wpUrl.trim() && !wpWxr.trim())
                }
                onClick={() => void work(evacuateWp)}
              >
                Run WordPress evacuation
              </button>
              {wpResult && (
                <div role="status">
                  <p>
                    Migrated <strong>{wpResult.documentsImported}</strong>{' '}
                    documents across{' '}
                    <strong>{wpResult.collectionsCreated.join(', ')}</strong> ·{' '}
                    <strong>{wpResult.redirectsCreated}</strong> 301 redirects ·{' '}
                    <strong>{wpResult.stagedReviewCount}</strong> staged review
                    items. <a href="/review">Review staged changes</a>
                  </p>
                </div>
              )}
            </div>
          )}
          {step === 'template' && (
            <>
              <label>
                Shop name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={100}
                />
              </label>
              <button
                disabled={!name.trim()}
                onClick={() => advance('pairings')}
              >
                Continue
              </button>
            </>
          )}
          {step === 'pairings' && (
            <div className="row">
              <button onClick={() => advance('preview', true)}>
                Include pastry and drink pairings
              </button>
              <button
                className="secondary"
                onClick={() => advance('preview', false)}
              >
                Skip pairings
              </button>
            </div>
          )}
          {step === 'preview' && (
            <>
              <p>
                <strong>{name}</strong> · pairings{' '}
                {pairings ? 'enabled' : 'disabled'}
              </p>
              {complete ? (
                <p role="status">
                  Setup saved. <a href="/">Show my shop</a>
                </p>
              ) : (
                <button
                  disabled={busy || !auth.isAdmin}
                  onClick={() => void work(accept)}
                >
                  Accept setup
                </button>
              )}
              {!auth.isAdmin && <p>An admin must accept the shop setup.</p>}
            </>
          )}
          {inspection && (
            <details>
              <summary>Show me what you built</summary>
              <h3>Collections and fields</h3>
              <pre>{JSON.stringify(inspection.schema, null, 2)}</pre>
              <h3>Low-stock view</h3>
              <pre>{JSON.stringify(inspection.filter, null, 2)}</pre>
              <h3>Trends report</h3>
              <pre>{JSON.stringify(inspection.report, null, 2)}</pre>
            </details>
          )}
        </section>
      ) : !auth.ai?.text ? (
        <div className="card">
          <h2>Chat is not configured</h2>
          <p>
            Ask the appliance owner to configure an AI provider key. You can use
            shop setup and trends now.
          </p>
        </div>
      ) : (
        <BaseChat />
      )}
      {mode === 'onboarding' && (
        <section className="card" aria-label="Conversation">
          {messages.map((m, i) => (
            <div className={`bubble ${m.role}`} key={i}>
              {m.content}
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void work(send)
            }}
          >
            <label>
              {mode === 'onboarding'
                ? 'Ask about the setup'
                : 'Message the agent'}
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={500}
              />
            </label>
            <button disabled={busy || !input.trim()}>Send</button>
          </form>
        </section>
      )}
      <section className="card">
        <h2>On-demand trends</h2>
        <p>
          Compare seven days with the preceding 28 days. The demo ends on{' '}
          {DEMO_END_DATE}.
        </p>
        <label>
          Report end date
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value)
              setReport(null)
              setStaged('')
            }}
          />
        </label>
        <button
          disabled={busy || !hydrated}
          onClick={() =>
            void work(async () => {
              setReport(
                (await callOp({
                  data: { name: 'baseTrends', input: { endDate } },
                })) as Report,
              )
              setStaged('')
            })
          }
        >
          Run trends report
        </button>
      </section>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {report && (
        <>
          <h2>{report.title}</h2>
          <ReportView result={report.result} />
          <details>
            <summary>Show report definition</summary>
            <pre>{JSON.stringify(report.query, null, 2)}</pre>
          </details>
          <button
            disabled={busy || !auth.permissions.includes('content.write')}
            onClick={() =>
              void work(async () => {
                const result = (await callOp({
                  data: { name: 'baseSubmitReport', input: { endDate } },
                })) as { reportId: string }
                setStaged(result.reportId)
              })
            }
          >
            Submit for review
          </button>
          {staged && (
            <p role="status">
              Report submitted. <a href="/review">Review changes</a> before
              publishing.
            </p>
          )}
        </>
      )}
    </BaseLayout>
  )
}
