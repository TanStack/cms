/**
 * `/report` — the ingest health report. A summary (pages, sections, links,
 * assets, nav-source breakdown) plus a severity-filtered, per-file issue list:
 * broken links/anchors, missing assets, unparseable frontmatter, unknown MDX,
 * and nav placement notes.
 */
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { Page } from '../components/shell'
import { getIngestReport } from '../ingest.api'
import type { IngestIssue } from '../ingest-artifacts.server'

export const Route = createFileRoute('/report')({
  loader: () => getIngestReport(),
  component: ReportPage,
})

const SEV_STYLE: Record<string, string> = {
  error: 'bg-red-50 text-red-700 border-red-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  info: 'bg-slate-50 text-slate-600 border-slate-200',
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--cms-border,#e6e8eb)] px-4 py-3">
      <div className="text-2xl font-semibold text-[var(--cms-heading,#1c2024)]">
        {value}
      </div>
      <div className="text-xs uppercase tracking-wide text-[var(--cms-muted,#6b7280)]">
        {label}
      </div>
    </div>
  )
}

function ReportPage() {
  const report = Route.useLoaderData()
  const [sev, setSev] = useState<'all' | 'error' | 'warning' | 'info'>(
    'warning',
  )

  if (!report) {
    return (
      <Page title="Ingest report" intro="No ingest has run yet.">
        <p className="text-sm text-[var(--cms-muted,#6b7280)]">
          Run <code>pnpm ingest &lt;docs-dir&gt;</code> (or the{' '}
          <code>docs-preview</code> launcher) to generate a report.
        </p>
      </Page>
    )
  }

  const { summary, issues } = report
  const shown = issues.filter((i) => sev === 'all' || i.severity === sev)
  const byFile = new Map<string, Array<IngestIssue>>()
  for (const i of shown) {
    const list = byFile.get(i.file) ?? []
    list.push(i)
    byFile.set(i.file, list)
  }

  return (
    <Page
      title="Ingest report"
      intro={`Ingested ${summary.pages} pages from ${report.docsDir}`}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label="Pages" value={summary.pages} />
        <Stat label="Sections" value={summary.sections} />
        <Stat label="Links checked" value={summary.linksChecked} />
        <Stat label="Assets" value={summary.assetsReferenced} />
        <Stat
          label="Warnings"
          value={
            summary.issuesBySeverity.warning + summary.issuesBySeverity.error
          }
        />
        <Stat label="Notes" value={summary.issuesBySeverity.info} />
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-[var(--cms-muted,#6b7280)]">Nav source:</span>
        {Object.entries(summary.navSource).map(([k, v]) => (
          <span
            key={k}
            className="rounded-full border border-[var(--cms-border,#e6e8eb)] px-2.5 py-0.5"
          >
            {k}: {v}
          </span>
        ))}
        {!summary.configJson ? (
          <span className="text-amber-700">no config.json — nav derived</span>
        ) : null}
      </div>

      <div className="mt-8 flex gap-2">
        {(['warning', 'error', 'info', 'all'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSev(s)}
            className={`rounded-md border px-3 py-1.5 text-sm capitalize ${
              sev === s
                ? 'border-[var(--cms-accent,#3b5bff)] text-[var(--cms-accent,#3b5bff)]'
                : 'border-[var(--cms-border,#e6e8eb)] text-[var(--cms-muted,#6b7280)]'
            }`}
          >
            {s}
            {s !== 'all'
              ? ` (${summary.issuesBySeverity[s]})`
              : ` (${summary.issues})`}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-5">
        {byFile.size === 0 ? (
          <p className="text-sm text-[var(--cms-muted,#6b7280)]">
            No {sev === 'all' ? '' : sev} issues. 🎉
          </p>
        ) : (
          [...byFile.entries()].map(([file, list]) => (
            <div key={file}>
              <div className="font-mono text-sm text-[var(--cms-heading,#1c2024)]">
                {file}
              </div>
              <ul className="mt-1 space-y-1">
                {list.map((i, n) => (
                  <li
                    key={n}
                    className={`rounded-md border px-3 py-2 text-sm ${SEV_STYLE[i.severity]}`}
                  >
                    <span className="font-medium">{i.kind}</span>
                    {i.location ? (
                      <span className="opacity-70"> · {i.location}</span>
                    ) : null}
                    <div className="mt-0.5 opacity-90">{i.message}</div>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </Page>
  )
}
