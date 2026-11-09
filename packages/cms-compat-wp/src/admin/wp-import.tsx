import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { AdminShell } from '@tanstack/cms-ui-react/primitives'
import { callOp } from '@tanstack/cms-api/start'
import type { WpImportSummary } from '../types'

export const Route = createFileRoute('/wp-import')({
  component: WpImportWizard,
})

type Mode = 'url' | 'wxr'

function WpImportWizard() {
  const [mode, setMode] = useState<Mode>('url')
  const [url, setUrl] = useState('')
  const [wxr, setWxr] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<WpImportSummary | null>(null)

  async function preview() {
    setBusy(true)
    setError(null)
    setSummary(null)
    try {
      const input = mode === 'url' ? { url } : { wxr }
      // `callOp` returns JsonValue for unregistered (plugin) ops; this op's
      // output is a WpImportSummary by construction.
      const result: unknown = await callOp({
        data: { name: 'compatWpImportPreview', input },
      })
      setSummary(result as WpImportSummary)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const tab = (value: Mode, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === value}
      onClick={() => setMode(value)}
      className={
        mode === value
          ? 'rounded bg-white px-3 py-1 text-xs font-medium text-neutral-900 shadow-2xs'
          : 'rounded px-3 py-1 text-xs font-medium text-neutral-600 hover:text-neutral-900'
      }
    >
      {label}
    </button>
  )

  return (
    <AdminShell>
      <div className="max-w-3xl space-y-6">
        <header>
          <h1 className="text-xl font-bold tracking-tight text-[var(--cms-admin-fg-strong)]">
            WordPress import
          </h1>
          <p className="mt-1 text-sm text-[var(--cms-admin-muted)]">
            Preview what a WordPress site would become in this CMS. Nothing is
            written — this is a dry run over the migration engine.
          </p>
        </header>

        <div className="space-y-3 rounded-lg border border-neutral-200 bg-white p-4">
          <div
            role="radiogroup"
            aria-label="Source"
            className="inline-flex items-center gap-1 rounded-md bg-neutral-100 p-1"
          >
            {tab('url', 'Site URL')}
            {tab('wxr', 'WXR file')}
          </div>

          {mode === 'url' ? (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-700">
                WordPress site URL
              </span>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm outline-none focus:border-indigo-500"
              />
            </label>
          ) : (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-neutral-700">
                WXR export contents
              </span>
              <textarea
                value={wxr}
                onChange={(e) => setWxr(e.target.value)}
                rows={6}
                placeholder="Paste the contents of your WordPress eXtended RSS (WXR) export…"
                className="w-full rounded-md border border-neutral-300 px-3 py-1.5 font-mono text-xs outline-none focus:border-indigo-500"
              />
            </label>
          )}

          <button
            type="button"
            onClick={() => void preview()}
            disabled={busy || (mode === 'url' ? !url : !wxr)}
            className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            {busy ? 'Previewing…' : 'Preview import'}
          </button>

          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
        </div>

        {summary && <ImportSummary summary={summary} />}
      </div>
    </AdminShell>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3 text-center">
      <div className="text-2xl font-bold tabular-nums text-neutral-900">
        {value}
      </div>
      <div className="text-xs text-neutral-500">{label}</div>
    </div>
  )
}

function ImportSummary({ summary }: { summary: WpImportSummary }) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-neutral-900">
          {summary.site.title}
        </h2>
        {summary.site.description && (
          <p className="text-sm text-neutral-500">{summary.site.description}</p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Entities" value={summary.entities} />
        <Stat label="Documents" value={summary.documents} />
        <Stat label="Redirects" value={summary.redirects} />
        <Stat label="Media" value={summary.media} />
      </div>

      {summary.collections.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-neutral-700">
            Collections ({summary.collections.length})
          </h3>
          <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-sm">
            {summary.collections.map((c) => (
              <li
                key={c.collectionName}
                className="flex items-center justify-between px-4 py-2"
              >
                <span>
                  <span className="font-medium text-neutral-900">
                    {c.label}
                  </span>{' '}
                  <span className="text-xs text-neutral-400">
                    {c.postType} · {c.fieldCount} fields
                  </span>
                </span>
                <span className="tabular-nums text-neutral-600">
                  {c.documentCount}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {summary.detectedPlugins.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-neutral-700">
            Detected plugins
          </h3>
          <ul className="flex flex-wrap gap-1.5">
            {summary.detectedPlugins.map((p) => (
              <li
                key={p}
                className="rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700"
              >
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}

      {summary.reportMarkdown && (
        <details className="rounded-lg border border-neutral-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-neutral-700">
            Human-review report
          </summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-xs text-neutral-600">
            {summary.reportMarkdown}
          </pre>
        </details>
      )}
    </div>
  )
}
