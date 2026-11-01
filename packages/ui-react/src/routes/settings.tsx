import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { ROLE_PERMISSIONS, collections, getCmsConfig } from '@tanstack/cms-core'
import {
  createApiKey,
  createDbUser,
  listActivityLog,
  listApiKeys,
  listDbUsers,
  listUserRoleMappings,
  removeUserRole,
  revokeApiKey,
  setDbUserDisabled,
  setUserRole,
} from '@tanstack/cms-api/start'
import { AdminShell } from '../components/admin-shell'
import { useCan } from '../lib/auth'
import { adminRich, adminT } from '../lib/i18n'
import type {
  ApiKeySummary,
  DbAuthUserSummary,
  UserRoleMappingSummary,
} from '@tanstack/cms-core/server'

export const Route = createFileRoute('/settings')({
  // Explicit return type: the inferred type aliases storage-internal records
  // (e.g. UserRoleMappingRecord), which the emitted .d.ts can't name portably
  // (TS2742). Naming the public summary types anchors it.
  loader: async (): Promise<{
    keys: Array<ApiKeySummary> | null
    mappings: Array<UserRoleMappingSummary> | null
    users: Array<DbAuthUserSummary> | null
    activity: Array<ActivityEntry> | null
  }> => {
    try {
      const [keys, mappings, users, activity] = await Promise.all([
        listApiKeys(),
        listUserRoleMappings(),
        listDbUsers(),
        // Isolated failure: a broken activity log shouldn't blank the page.
        listActivityLog({ data: { limit: 50, offset: 0 } }).then(
          (r) => r.entries as Array<ActivityEntry>,
          () => null,
        ),
      ])
      return { keys, mappings, users, activity }
    } catch {
      return { keys: null, mappings: null, users: null, activity: null }
    }
  },
  component: SettingsPage,
})

function roleNames(): Array<string> {
  let custom: Array<string> = []
  try {
    custom = Object.keys(getCmsConfig().roles ?? {})
  } catch {
    // config not registered on this side
  }
  return [...new Set([...Object.keys(ROLE_PERMISSIONS), ...custom])]
}

/** One entry in the read-only activity log. Local + portable (avoids TS2742). */
interface ActivityEntry {
  id: string
  actor: string
  at: string
  action?: string
  target?: string
  collection?: string
  docId?: string
  type?: string
  decision?: string
}

function describeEntry(entry: ActivityEntry): string {
  const target = entry.target ?? ''
  if (entry.action === 'apikey.create')
    return adminT('settings.activityApiKeyCreate', { target })
  if (entry.action === 'apikey.revoke')
    return adminT('settings.activityApiKeyRevoke', { target })
  if (entry.action === 'settings.update')
    return adminT('settings.activitySettingsUpdate', { target })
  if (entry.decision) {
    return adminT('settings.activityReview', {
      decision: entry.decision,
      type: entry.type ?? '',
      collection: entry.collection ?? '',
    })
  }
  return adminT('settings.activityGeneric', {
    action: entry.action ?? '',
    target,
  })
}

function SettingsPage() {
  const { keys, mappings, users, activity } = Route.useLoaderData()
  const canManage = useCan('settings.manage')

  if (!canManage || !keys) {
    return (
      <AdminShell>
        <p className="rounded-lg border border-dashed border-neutral-300 px-4 py-8 text-center text-sm text-neutral-500">
          {adminT('settings.adminOnly')}
        </p>
      </AdminShell>
    )
  }

  return (
    <AdminShell>
      <div className="space-y-12">
        <ApiKeysSection keys={keys} />
        <AccessSection mappings={mappings ?? []} />
        {(users ?? []).length > 0 && <UsersSection users={users ?? []} />}
        <ActivitySection activity={activity} />
      </div>
    </AdminShell>
  )
}

type ApiKey = NonNullable<Awaited<ReturnType<typeof listApiKeys>>>[number]

function ApiKeysSection({ keys }: { keys: Array<ApiKey> }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [role, setRole] = useState('author')
  const [scope, setScope] = useState<Array<string>>([])
  const [created, setCreated] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
    <div className="space-y-8">
      <div>
        <h2 className="text-lg font-semibold">{adminT('settings.apiKeys')}</h2>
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
            {Object.values(collections())
              .filter((c) => !c.system)
              .map((c) => (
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
    </div>
  )
}

type Mapping = NonNullable<
  Awaited<ReturnType<typeof listUserRoleMappings>>
>[number]

function AccessSection({ mappings }: { mappings: Array<Mapping> }) {
  const router = useRouter()
  const [identifier, setIdentifier] = useState('')
  const [role, setRole] = useState('editor')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onGrant(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const value = identifier.trim()
    // An "@" makes it an email; otherwise treat it as the provider user id.
    const data = value.includes('@')
      ? { email: value, role }
      : { userId: value, role }
    try {
      await setUserRole({ data })
      setIdentifier('')
      await router.invalidate()
    } catch (err) {
      setError(
        err instanceof Error ? err.message : adminT('settings.createFailed'),
      )
    } finally {
      setBusy(false)
    }
  }

  async function onRemove(id: string) {
    setBusy(true)
    try {
      await removeUserRole({ data: { id } })
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{adminT('settings.access')}</h2>
        <p className="text-sm text-neutral-500">
          {adminT('settings.accessIntro')}
        </p>
      </div>

      <form
        onSubmit={(e) => void onGrant(e)}
        className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-white p-4"
        aria-label={adminT('settings.grantAccess')}
      >
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('settings.userIdentifier')}{' '}
            <span className="font-normal text-neutral-400">
              {adminT('settings.userIdentifierHint')}
            </span>
          </span>
          <input
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={adminT('settings.userIdentifierPlaceholder')}
            required
            className="w-72 rounded-md border border-neutral-300 px-3 py-1.5"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('settings.role')}
          </span>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-1.5"
          >
            {roleNames().map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={busy || !identifier.trim()}
          className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {adminT('settings.grantAccess')}
        </button>
        {error && <p className="w-full text-sm text-red-700">{error}</p>}
      </form>

      {mappings.length === 0 ? (
        <p className="text-sm text-neutral-400">
          {adminT('settings.noMappings')}
        </p>
      ) : (
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
          {mappings.map((m) => {
            const who = m.email ?? m.userId ?? m.id
            return (
              <li
                key={m.id}
                className="flex items-center gap-4 px-4 py-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{who}</div>
                  <div className="text-xs text-neutral-500">
                    {m.role}
                    {' · '}
                    {m.collections?.length
                      ? m.collections.join(', ')
                      : adminT('settings.mappingScope')}
                    {m.email && m.userId ? (
                      <>
                        {' · '}
                        {adminT('settings.mappingId', { id: m.userId })}
                      </>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRemove(m.id)}
                  aria-label={adminT('settings.removeMapping', { name: who })}
                  className="rounded-md px-3 py-1 text-xs font-medium text-red-600 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-40"
                >
                  {adminT('settings.remove')}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

type DbUser = NonNullable<Awaited<ReturnType<typeof listDbUsers>>>[number]

function UsersSection({ users }: { users: Array<DbUser> }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState('author')
  const [password, setPassword] = useState('')
  const [invite, setInvite] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onCreate(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await createDbUser({
        data: {
          email: email.trim(),
          name: name.trim() || undefined,
          role,
          password: password || undefined,
        },
      })
      setInvite(res.inviteToken ?? null)
      setEmail('')
      setName('')
      setPassword('')
      await router.invalidate()
    } catch (err) {
      setError(
        err instanceof Error ? err.message : adminT('settings.createFailed'),
      )
    } finally {
      setBusy(false)
    }
  }

  async function onToggle(id: string, disabled: boolean) {
    setBusy(true)
    try {
      await setDbUserDisabled({ data: { id, disabled } })
      await router.invalidate()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{adminT('settings.users')}</h2>
        <p className="text-sm text-neutral-500">
          {adminT('settings.usersIntro')}
        </p>
      </div>

      {invite && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm"
        >
          <p className="font-medium text-emerald-900">
            {adminT('settings.inviteToken')}
          </p>
          <code className="mt-2 block break-all rounded bg-white px-3 py-2 font-mono text-xs text-neutral-900 ring-1 ring-emerald-200">
            {invite}
          </code>
          <button
            type="button"
            onClick={() => setInvite(null)}
            className="mt-2 text-xs font-medium text-emerald-800 hover:underline"
          >
            {adminT('settings.done')}
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => void onCreate(e)}
        className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-white p-4"
      >
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('settings.email')}
          </span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={adminT('settings.emailPlaceholder')}
            required
            className="w-64 rounded-md border border-neutral-300 px-3 py-1.5"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('settings.name')}
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-40 rounded-md border border-neutral-300 px-3 py-1.5"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('settings.role')}
          </span>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-1.5"
          >
            {roleNames().map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-neutral-700">
            {adminT('settings.password')}{' '}
            <span className="font-normal text-neutral-400">
              {adminT('settings.passwordHint')}
            </span>
          </span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-48 rounded-md border border-neutral-300 px-3 py-1.5"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !email.trim()}
          className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {adminT('settings.createUser')}
        </button>
        {error && <p className="w-full text-sm text-red-700">{error}</p>}
      </form>

      {users.length === 0 ? (
        <p className="text-sm text-neutral-400">{adminT('settings.noUsers')}</p>
      ) : (
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
          {users.map((u) => (
            <li
              key={u.id}
              className="flex items-center gap-4 px-4 py-3 text-sm"
            >
              <div className="min-w-0 flex-1">
                <div className="font-medium">{u.name ?? u.email}</div>
                <div className="text-xs text-neutral-500">
                  {u.email} · {u.role}
                  {u.pending ? ` · ${adminT('settings.pending')}` : ''}
                  {u.disabled ? ` · ${adminT('settings.disabled')}` : ''}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onToggle(u.id, !u.disabled)}
                className="rounded-md px-3 py-1 text-xs font-medium text-neutral-700 ring-1 ring-neutral-200 hover:bg-neutral-50 disabled:opacity-40"
              >
                {u.disabled
                  ? adminT('settings.enable')
                  : adminT('settings.disable')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ActivitySection({
  activity,
}: {
  activity: Array<ActivityEntry> | null
}) {
  return (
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
  )
}
