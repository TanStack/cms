/**
 * `/ai-settings` — BYOK. Paste an Anthropic key to enable the read-only `/ask`
 * chat without setting an env var. The key is stored in the app's data dir
 * (see byok.server.ts); an env var, when set, always wins and the field is
 * read-only. Nothing here is required for search or preview.
 */
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { Page } from '../components/shell'
import { byokClear, byokSet, byokStatus } from '../byok.api'

export const Route = createFileRoute('/ai-settings')({
  loader: () => byokStatus(),
  component: AiSettings,
})

function AiSettings() {
  const status = Route.useLoaderData()
  const router = useRouter()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const fromEnv = status.source === 'env'
  const active = status.source !== 'none'

  async function save() {
    if (!key.trim()) return
    setBusy(true)
    try {
      await byokSet({ data: { key: key.trim() } })
      setKey('')
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  async function clear() {
    setBusy(true)
    try {
      await byokClear()
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page
      title="AI settings"
      intro="The read-only Ask-the-docs chat uses Claude. Provide a key here or set ANTHROPIC_API_KEY."
    >
      <dl className="mb-6 grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
        <dt className="text-[var(--cms-muted,#6b7280)]">Status</dt>
        <dd>
          {active ? (
            <span className="font-medium text-green-700">
              Enabled{fromEnv ? ' (from environment)' : ' (stored key)'}
            </span>
          ) : (
            <span className="font-medium text-amber-700">
              No key — Ask is disabled; search and preview still work
            </span>
          )}
        </dd>
        <dt className="text-[var(--cms-muted,#6b7280)]">Model</dt>
        <dd className="font-mono">{status.model}</dd>
      </dl>

      {fromEnv ? (
        <p className="max-w-[46rem] text-sm text-[var(--cms-muted,#6b7280)]">
          A key is set via <code>ANTHROPIC_API_KEY</code> in the environment, so
          it takes precedence. Unset it to paste a key here instead.
        </p>
      ) : (
        <div className="max-w-[40rem]">
          <label
            htmlFor="byok"
            className="block text-sm font-medium text-[var(--cms-heading,#1c2024)]"
          >
            Anthropic API key
          </label>
          <input
            id="byok"
            type="password"
            value={key}
            autoComplete="off"
            placeholder="sk-ant-…"
            onChange={(e) => setKey(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--cms-border,#e6e8eb)] px-3 py-2 font-mono text-sm"
          />
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              disabled={busy || !key.trim()}
              onClick={save}
              className="rounded-md bg-[var(--cms-accent,#3b5bff)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              Save key
            </button>
            {status.source === 'stored' ? (
              <button
                type="button"
                disabled={busy}
                onClick={clear}
                className="rounded-md border border-[var(--cms-border,#e6e8eb)] px-4 py-2 text-sm disabled:opacity-50"
              >
                Clear stored key
              </button>
            ) : null}
          </div>
          <p className="mt-3 text-xs text-[var(--cms-muted,#6b7280)]">
            Stored in this preview’s data directory for local use only.
          </p>
        </div>
      )}
    </Page>
  )
}
