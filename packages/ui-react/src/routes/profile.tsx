import { createFileRoute } from '@tanstack/react-router'
import { AdminShell } from '../primitives'
import { adminT } from '../lib/i18n'
import type { AdminMessageId } from '../lib/i18n'
import { useCmsAuth } from '../lib/auth'
import { useAdminTheme } from '../lib/admin-theme'
import type { AdminThemePreference } from '../lib/admin-theme'
import '../app-renderers'

export const Route = createFileRoute('/profile')({
  component: ProfilePage,
})

const THEME_OPTIONS: Array<{
  value: AdminThemePreference
  label: AdminMessageId
}> = [
  { value: 'light', label: 'theme.light' },
  { value: 'dark', label: 'theme.dark' },
  { value: 'system', label: 'theme.system' },
]

function ProfilePage() {
  const session = useCmsAuth()
  const { user, role, permissions, scope, ai, isAuthenticated } = session
  const { preference, setPreference } = useAdminTheme()

  return (
    <AdminShell>
      <div className="max-w-2xl space-y-6">
        <header>
          <h1 className="text-xl font-bold tracking-tight text-[var(--cms-admin-fg-strong)]">
            {adminT('profile.title')}
          </h1>
        </header>

        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-neutral-900">
            {adminT('profile.identity')}
          </h2>
          {isAuthenticated && user ? (
            <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
              <dt className="text-neutral-500">{adminT('profile.name')}</dt>
              <dd className="text-neutral-900">{user.name ?? '—'}</dd>
              <dt className="text-neutral-500">{adminT('profile.email')}</dt>
              <dd className="text-neutral-900">{user.email ?? '—'}</dd>
              <dt className="text-neutral-500">{adminT('profile.userId')}</dt>
              <dd className="font-mono text-xs text-neutral-700">
                {user.id}
              </dd>
            </dl>
          ) : (
            <p className="text-sm text-neutral-500">{adminT('profile.anon')}</p>
          )}
        </section>

        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-neutral-900">
            {adminT('profile.access')}
          </h2>
          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-2">
              <span className="text-neutral-500">{adminT('profile.role')}</span>
              {role ? (
                <span className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                  {role}
                </span>
              ) : (
                <span className="text-neutral-500">
                  {adminT('profile.noRole')}
                </span>
              )}
            </div>

            <div>
              <span className="text-neutral-500">
                {adminT('profile.permissions')}
              </span>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {permissions.length === 0 ? (
                  <li className="text-xs text-neutral-400">—</li>
                ) : (
                  permissions.map((p) => (
                    <li
                      key={p}
                      className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-700"
                    >
                      {p}
                    </li>
                  ))
                )}
              </ul>
            </div>

            {scope?.collections?.length ? (
              <p className="text-xs text-neutral-600">
                {adminT('profile.scopeCollections', {
                  list: scope.collections.join(', '),
                })}
              </p>
            ) : null}
            {scope?.apiKeyId ? (
              <p className="font-mono text-xs text-neutral-500">
                {adminT('profile.apiKey', { id: scope.apiKeyId })}
              </p>
            ) : null}

            <div className="flex items-center gap-2">
              <span className="text-neutral-500">{adminT('profile.ai')}</span>
              {ai?.text || ai?.image ? (
                <span className="flex gap-1.5">
                  {ai.text && (
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      {adminT('profile.aiText')}
                    </span>
                  )}
                  {ai.image && (
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      {adminT('profile.aiImage')}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-xs text-neutral-400">
                  {adminT('profile.aiNone')}
                </span>
              )}
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-neutral-900">
            {adminT('profile.preferences')}
          </h2>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-neutral-500">{adminT('profile.theme')}</span>
            <div
              role="radiogroup"
              aria-label={adminT('profile.theme')}
              className="flex items-center gap-1 rounded-md bg-neutral-100 p-1"
            >
              {THEME_OPTIONS.map((opt) => {
                const active = preference === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setPreference(opt.value)}
                    className={
                      active
                        ? 'rounded bg-white px-2.5 py-1 text-xs font-medium text-neutral-900 shadow-2xs'
                        : 'rounded px-2.5 py-1 text-xs font-medium text-neutral-600 hover:text-neutral-900'
                    }
                  >
                    {adminT(opt.label)}
                  </button>
                )
              })}
            </div>
          </div>
        </section>
      </div>
    </AdminShell>
  )
}
