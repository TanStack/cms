import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { useForm } from '@tanstack/react-form'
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
import { AdminShell } from '../primitives'
import { useCan } from '../lib/auth'
import { adminRich, adminT } from '../lib/i18n'
import type {
  ApiKeySummary,
  DbAuthUserSummary,
  UserRoleMappingSummary,
} from '@tanstack/cms-core/server'
import '../app-renderers'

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
  const [created, setCreated] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const form = useForm({
    defaultValues: {
      name: '',
      role: 'author',
      collections: [] as Array<string>,
    },
    onSubmit: async ({ value }) => {
      setBusy(true)
      setError(null)
      try {
        const res = await createApiKey({
          data: {
            name: value.name.trim(),
            role: value.role,
            collections: value.collections.length
              ? value.collections
              : undefined,
          },
        })
        setCreated(res.key)
        form.reset()
        await router.invalidate()
      } catch (err) {
        setError(
          err instanceof Error ? err.message : adminT('settings.createFailed'),
        )
      } finally {
        setBusy(false)
      }
    },
  })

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
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          void form.handleSubmit()
        }}
        className="space-y-3 rounded-lg border border-neutral-200 bg-white p-4"
        aria-label={adminT('settings.createForm')}
      >
        <div className="grid grid-cols-2 gap-3">
          <form.Field
            name="name"
            children={(field) => (
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-neutral-700">
                  {adminT('settings.name')}
                </span>
                <input
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  placeholder={adminT('settings.namePlaceholder')}
                  required
                  className="w-full rounded-md border border-neutral-300 px-3 py-1.5"
                />
              </label>
            )}
          />
          <form.Field
            name="role"
            children={(field) => (
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-neutral-700">
                  {adminT('settings.role')}
                </span>
                <select
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  className="w-full rounded-md border border-neutral-300 px-3 py-1.5"
                >
                  {roleNames().map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            )}
          />
        </div>
        <form.Field
          name="collections"
          children={(field) => (
            <fieldset className="text-sm">
              <legend className="mb-1 font-medium text-neutral-700">
                {adminT('settings.collections')}{' '}
                <span className="font-normal text-neutral-500">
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
                        checked={field.state.value.includes(c.name)}
                        onBlur={field.handleBlur}
                        onChange={(e) =>
                          field.handleChange(
                            e.target.checked
                              ? [...field.state.value, c.name]
                              : field.state.value.filter((n) => n !== c.name),
                          )
                        }
                      />
                      {c.label}
                    </label>
                  ))}
              </div>
            </fieldset>
          )}
        />
        {error && <p className="text-sm text-red-700">{error}</p>}
        <form.Subscribe
          selector={(s) => [s.values.name, s.isSubmitting] as const}
          children={([nameVal, isSubmitting]) => (
            <button
              type="submit"
              disabled={busy || isSubmitting || !nameVal.trim()}
              className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            >
              {adminT('settings.create')}
            </button>
          )}
        />
      </form>

      <section aria-labelledby="active-keys">
        <h3 id="active-keys" className="mb-2 text-sm font-semibold">
          {adminT('settings.activeKeys')}
        </h3>
        {active.length === 0 ? (
          <p className="text-sm text-neutral-500">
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
          <p className="mt-2 text-xs text-neutral-500">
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const form = useForm({
    defaultValues: {
      identifier: '',
      role: 'editor',
    },
    onSubmit: async ({ value }) => {
      setBusy(true)
      setError(null)
      const trimmed = value.identifier.trim()
      // An "@" makes it an email; otherwise treat it as the provider user id.
      const data = trimmed.includes('@')
        ? { email: trimmed, role: value.role }
        : { userId: trimmed, role: value.role }
      try {
        await setUserRole({ data })
        form.reset()
        await router.invalidate()
      } catch (err) {
        setError(
          err instanceof Error ? err.message : adminT('settings.createFailed'),
        )
      } finally {
        setBusy(false)
      }
    },
  })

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
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          void form.handleSubmit()
        }}
        className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-white p-4"
        aria-label={adminT('settings.grantAccess')}
      >
        <form.Field
          name="identifier"
          children={(field) => (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.userIdentifier')}{' '}
                <span className="font-normal text-neutral-500">
                  {adminT('settings.userIdentifierHint')}
                </span>
              </span>
              <input
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
                onBlur={field.handleBlur}
                placeholder={adminT('settings.userIdentifierPlaceholder')}
                required
                className="w-72 rounded-md border border-neutral-300 px-3 py-1.5"
              />
            </label>
          )}
        />
        <form.Field
          name="role"
          children={(field) => (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.role')}
              </span>
              <select
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
                onBlur={field.handleBlur}
                className="rounded-md border border-neutral-300 px-3 py-1.5"
              >
                {roleNames().map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          )}
        />
        <form.Subscribe
          selector={(s) => [s.values.identifier, s.isSubmitting] as const}
          children={([identifierVal, isSubmitting]) => (
            <button
              type="submit"
              disabled={busy || isSubmitting || !identifierVal.trim()}
              className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            >
              {adminT('settings.grantAccess')}
            </button>
          )}
        />
        {error && <p className="w-full text-sm text-red-700">{error}</p>}
      </form>

      {mappings.length === 0 ? (
        <p className="text-sm text-neutral-500">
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
  const [invite, setInvite] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const form = useForm({
    defaultValues: {
      email: '',
      name: '',
      role: 'author',
      password: '',
    },
    onSubmit: async ({ value }) => {
      setBusy(true)
      setError(null)
      try {
        const res = await createDbUser({
          data: {
            email: value.email.trim(),
            name: value.name.trim() || undefined,
            role: value.role,
            password: value.password || undefined,
          },
        })
        setInvite(res.inviteToken ?? null)
        form.reset()
        await router.invalidate()
      } catch (err) {
        setError(
          err instanceof Error ? err.message : adminT('settings.createFailed'),
        )
      } finally {
        setBusy(false)
      }
    },
  })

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
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          void form.handleSubmit()
        }}
        className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-white p-4"
      >
        <form.Field
          name="email"
          children={(field) => (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.email')}
              </span>
              <input
                type="email"
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
                onBlur={field.handleBlur}
                placeholder={adminT('settings.emailPlaceholder')}
                required
                className="w-64 rounded-md border border-neutral-300 px-3 py-1.5"
              />
            </label>
          )}
        />
        <form.Field
          name="name"
          children={(field) => (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.name')}
              </span>
              <input
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
                onBlur={field.handleBlur}
                className="w-40 rounded-md border border-neutral-300 px-3 py-1.5"
              />
            </label>
          )}
        />
        <form.Field
          name="role"
          children={(field) => (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.role')}
              </span>
              <select
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
                onBlur={field.handleBlur}
                className="rounded-md border border-neutral-300 px-3 py-1.5"
              >
                {roleNames().map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          )}
        />
        <form.Field
          name="password"
          children={(field) => (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-neutral-700">
                {adminT('settings.password')}{' '}
                <span className="font-normal text-neutral-500">
                  {adminT('settings.passwordHint')}
                </span>
              </span>
              <input
                type="password"
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
                onBlur={field.handleBlur}
                className="w-48 rounded-md border border-neutral-300 px-3 py-1.5"
              />
            </label>
          )}
        />
        <form.Subscribe
          selector={(s) => [s.values.email, s.isSubmitting] as const}
          children={([emailVal, isSubmitting]) => (
            <button
              type="submit"
              disabled={busy || isSubmitting || !emailVal.trim()}
              className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            >
              {adminT('settings.createUser')}
            </button>
          )}
        />
        {error && <p className="w-full text-sm text-red-700">{error}</p>}
      </form>

      {users.length === 0 ? (
        <p className="text-sm text-neutral-500">{adminT('settings.noUsers')}</p>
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
        <p className="text-sm text-neutral-500">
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
                className="shrink-0 text-xs text-neutral-500"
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
