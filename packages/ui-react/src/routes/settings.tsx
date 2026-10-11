import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { ROLE_PERMISSIONS, collections, getCmsConfig } from '@tanstack/cms-core'
import {
  createApiKey,
  listActivityLog,
  listApiKeys,
  revokeApiKey,
} from '@tanstack/cms-api/start'
import { AdminShell } from '../components/admin-shell'
import { useCan } from '../lib/auth'
import { adminRich, adminT } from '../lib/i18n'

interface AuditEntry {
  id: string
  actor: string
  at: string
  action?: string
  target?: string
  collection?: string
  docId?: string
  type?: string
  decision?: 'approved' | 'rejected'
}

export const Route = createFileRoute('/settings')({
  loader: async () => {
    try {
      const [keys, activity] = await Promise.all([
        listApiKeys(),
        listActivityLog({ data: { limit: 50, offset: 0 } }).then(
          (r) => r.entries as Array<AuditEntry>,
          () => null,
        ),
      ])
      return { keys, activity }
    } catch {
      return { keys: null, activity: null }
    }
  },
  component: SettingsPage,
})

/** A human-readable one-line summary of an audit entry, never showing secrets. */
function describeEntry(entry: AuditEntry): string {
  const target = entry.target ?? ''
  if (entry.action === 'apikey.create')
    return adminT('settings.activityApiKeyCreate', { target })
  if (entry.action === 'apikey.revoke')
    return adminT('settings.activityApiKeyRevoke', { target })
  if (entry.action === 'settings.update')
    return adminT('settings.activitySettingsUpdate', { target })
  if (entry.action)
    return adminT('settings.activityGeneric', { action: entry.action, target })
  // Legacy review-decision entry.
  if (entry.decision)
    return adminT('settings.activityReview', {
      decision: entry.decision,
      type: entry.type ?? 'change',
      collection: entry.collection ?? '',
    })
  return adminT('settings.activityGeneric', {
    action: entry.type ?? 'action',
    target: entry.collection ?? '',
  })
}

function roleNames(): Array<string> {
  let custom: Array<string> = []
  try {
    custom = Object.keys(getCmsConfig().roles ?? {})
  } catch {
    // config not registered on this side
  }
  return [...new Set([...Object.keys(ROLE_PERMISSIONS), ...custom])]
}

function SettingsPage() {
  const { keys, activity } = Route.useLoaderData()
  const canManage = useCan('settings.manage')
  const router = useRouter()
  const [name, setName] = useState('')
  const [role, setRole] = useState('author')
  const [scope, setScope] = useState<Array<string>>([])
  const [created, setCreated] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!canManage || !keys) {
    return (
      <AdminShell>
        <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-8 text-center text-sm text-neutral-500">
          {adminT('settings.adminOnly')}
        </p>
      </AdminShell>
    )
  }

  async function onCreate(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await createApiKey({
        data: {
          name: name.trim(),
          role,
          collections: scope.length ? scope : undefined,
        },
      })
      setCreated(res.key)
      setName('')
      setScope([])
      await router.invalidate()
    } catch (err) {
      setError(
        err instanceof Error ? err.message : adminT('settings.createFailed'),
      )
    } finally {
      setBusy(false)
    }
  }

  async function onRevoke(id: string) {
    setBusy(true)
    try {
      await revokeApiKey({ data: { id } })
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  const active = keys.filter((k) => !k.revokedAt)
  const revoked = keys.filter((k) => k.revokedAt)

  return (
    <AdminShell>
      <div className="space-y-8">
        <div>
          <h2 className="text-lg font-semibold">
            {adminT('settings.apiKeys')}
          </h2>
          <p className="text-sm text-neutral-500">
            {adminRich('settings.intro', {
              header: <code>Authorization: Bearer …</code>,
            })}
          </p>
        </div>

        {created && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm"
          >
            <p className="font-medium text-emerald-900">
              {adminT('settings.copyNow')}
            </p>
            <code className="mt-2 block break-all rounded bg-white px-3 py-2 font-mono text-xs text-neutral-900 ring-1 ring-emerald-200">
              {created}
            </code>
            <button
              type="button"
              onClick={() => setCreated(null)}
              className="mt-2 text-xs font-medium text-emerald-800 hover:underline"
            >
              {adminT('settings.done')}
            </button>
          </div>
        )}

        <form
          onSubmit={(e) => void onCreate(e)}
          className="space-y-3 rounded-lg border border-neutral-200 bg-white p-4"
          aria-label={adminT('settings.createForm')}
        >
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.name')}
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={adminT('settings.namePlaceholder')}
                required
                className="w-full rounded-md border border-neutral-300 px-3 py-1.5"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.role')}
              </span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="w-full rounded-md border border-neutral-300 px-3 py-1.5"
              >
                {roleNames().map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium text-neutral-700">
              {adminT('settings.collections')}{' '}
              <span className="font-normal text-neutral-400">
                {adminT('settings.collectionsHint')}
              </span>
            </legend>
            <div className="flex flex-wrap gap-3">
              {Object.values(collections()).map((c) => (
                <label key={c.name} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={scope.includes(c.name)}
                    onChange={(e) =>
                      setScope((s) =>
                        e.target.checked
                          ? [...s, c.name]
                          : s.filter((n) => n !== c.name),
                      )
                    }
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>
          {error && <p className="text-sm text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            {adminT('settings.create')}
          </button>
        </form>

        <section aria-labelledby="active-keys">
          <h3 id="active-keys" className="mb-2 text-sm font-semibold">
            {adminT('settings.activeKeys')}
          </h3>
          {active.length === 0 ? (
            <p className="text-sm text-neutral-400">
              {adminT('settings.noKeys')}
            </p>
          ) : (
            <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
              {active.map((k) => (
                <li
                  key={k.id}
                  className="flex items-center gap-4 px-4 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{k.name}</div>
                    <div className="text-xs text-neutral-500">
                      <code>{k.prefix}…</code> · {k.role}
                      {k.collections ? ` · ${k.collections.join(', ')}` : ''}
                      {' · '}
                      {k.lastUsedAt
                        ? adminT('settings.lastUsed', {
                            date: new Date(k.lastUsedAt).toLocaleString(),
                          })
                        : adminT('settings.neverUsed')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRevoke(k.id)}
                    aria-label={adminT('settings.revokeKey', { name: k.name })}
                    className="rounded-md px-3 py-1 text-xs font-medium text-red-600 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-40"
                  >
                    {adminT('settings.revoke')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {revoked.length > 0 && (
            <p className="mt-2 text-xs text-neutral-400">
              {adminT('settings.revokedCount', { count: revoked.length })}
            </p>
          )}
        </section>

        <section aria-labelledby="activity-log">
          <h3 id="activity-log" className="mb-1 text-sm font-semibold">
            {adminT('settings.activityLog')}
          </h3>
          <p className="mb-2 text-sm text-neutral-500">
            {adminT('settings.activityIntro')}
          </p>
          {activity === null ? (
            <p className="text-sm text-red-700">
              {adminT('settings.activityLoadFailed')}
            </p>
          ) : activity.length === 0 ? (
            <p className="text-sm text-neutral-400">
              {adminT('settings.activityEmpty')}
            </p>
          ) : (
            <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
              {activity.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <div className="truncate">{describeEntry(entry)}</div>
                    <div className="text-xs text-neutral-500">
                      {adminT('settings.activityActor', { actor: entry.actor })}
                    </div>
                  </div>
                  <time
                    dateTime={entry.at}
                    className="shrink-0 text-xs text-neutral-400"
                  >
                    {new Date(entry.at).toLocaleString()}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AdminShell>
  )
}
