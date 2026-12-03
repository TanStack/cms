import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useAdminTheme, useCmsAuth } from '@tanstack/cms-ui-react'
import {
  getInstanceSettings,
  inviteOrCreatePrmUser,
  listPrmUsers,
  saveInstanceSettings,
  togglePrmUserDisabled,
} from '../instance.functions'
import { AppShell, PageHeader, PageMain } from '../components/app-shell'
import {
  Button,
  Card,
  Eyebrow,
  cx,
  fieldClass,
  fieldLabelClass,
} from '../components/ui'
import type { PublicInstanceInfo } from '../instance.server'

export const Route = createFileRoute('/prm-settings')({
  component: PrmSettingsPage,
})

type UserSummary = Awaited<ReturnType<typeof listPrmUsers>>[number]

function PrmSettingsPage() {
  const { user, role } = useCmsAuth()
  const { preference, setPreference } = useAdminTheme()
  const [info, setInfo] = useState<PublicInstanceInfo | null>(null)
  const [users, setUsers] = useState<Array<UserSummary>>([])
  const [name, setName] = useState('')
  const [tagline, setTagline] = useState('')
  const [approvalRequired, setApprovalRequired] = useState(false)
  const [searchProvider, setSearchProvider] = useState<
    'exa' | 'tavily' | 'stub'
  >('exa')
  const [saving, setSaving] = useState(false)
  const [savedBanner, setSavedBanner] = useState<string | null>(null)

  const [inviteName, setInviteName] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'member' | 'owner' | 'viewer'>(
    'member',
  )
  const [invitePassword, setInvitePassword] = useState('')
  const [inviteLink, setInviteLink] = useState<string | null>(null)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [inviting, setInviting] = useState(false)

  useEffect(() => {
    void getInstanceSettings().then((s) => {
      setInfo(s)
      setName(s.name)
      setTagline(s.tagline)
      setApprovalRequired(s.approvalRequired)
      setSearchProvider(s.searchProvider)
    })
    void listPrmUsers()
      .then((u) => setUsers(u))
      .catch(() => {})
  }, [])

  const isOwnerOrAdmin = role === 'owner' || role === 'admin'

  async function onSaveSettings(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setSavedBanner(null)
    try {
      const updated = await saveInstanceSettings({
        data: {
          name: name.trim() || 'My PRM',
          tagline: tagline.trim(),
          approvalRequired,
          searchProvider,
        },
      })
      setInfo(updated)
      setSavedBanner('Instance settings saved to prm.json.')
    } finally {
      setSaving(false)
    }
  }

  async function onCreateOrInviteUser(e: React.FormEvent) {
    e.preventDefault()
    setInviting(true)
    setInviteError(null)
    setInviteLink(null)
    try {
      const res = await inviteOrCreatePrmUser({
        data: {
          name: inviteName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
          ...(invitePassword.trim() ? { password: invitePassword.trim() } : {}),
        },
      })
      setInviteName('')
      setInviteEmail('')
      setInvitePassword('')
      if (res.inviteToken) {
        const origin =
          typeof window !== 'undefined' ? window.location.origin : ''
        setInviteLink(`${origin}/invite/${res.inviteToken}`)
      }
      const nextUsers = await listPrmUsers()
      setUsers(nextUsers)
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'Failed to invite user.',
      )
    } finally {
      setInviting(false)
    }
  }

  async function onToggleDisabled(id: string, disabled: boolean) {
    const nextUsers = await togglePrmUserDisabled({ data: { id, disabled } })
    setUsers(nextUsers)
  }

  async function onLogout() {
    await fetch('/api/prm-auth/logout', { method: 'POST' })
    window.location.assign('/login')
  }

  return (
    <AppShell active="settings">
      <PageMain className="gap-6">
        <PageHeader
          eyebrow="Instance & Household"
          title="Settings."
          lede="Manage your PRM instance, approval workflow, theme preference, and family or team members."
        />
        <Card className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <Eyebrow>Appearance</Eyebrow>
              <h2 className="m-0 mt-1 font-display text-xl font-bold">
                Light &amp; dark theme
              </h2>
            </div>
            <div
              role="group"
              aria-label="Color theme"
              className="inline-flex rounded-full border border-line-strong bg-paper p-1"
            >
              {(['light', 'dark', 'system'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPreference(mode)}
                  className={cx(
                    'min-h-9 cursor-pointer rounded-full px-3.5 text-xs font-semibold capitalize transition-colors',
                    preference === mode
                      ? 'bg-ink text-paper'
                      : 'text-ink-2 hover:text-ink',
                  )}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </Card>

        <Card className="flex flex-col gap-5 p-5 sm:p-6">
          <div>
            <Eyebrow>Instance configuration (prm.json)</Eyebrow>
            <h2 className="m-0 mt-1 font-display text-xl font-bold">
              Instance &amp; approval workflow
            </h2>
            {info && (
              <p className="m-0 mt-1 font-mono text-xs text-ink-3">
                Data directory: {info.dataDir}
              </p>
            )}
          </div>

          <form onSubmit={onSaveSettings} className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className={fieldLabelClass}>Instance name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={fieldClass}
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className={fieldLabelClass}>Web search provider</span>
                <select
                  value={searchProvider}
                  onChange={(e) =>
                    setSearchProvider(
                      e.target.value as 'exa' | 'tavily' | 'stub',
                    )
                  }
                  className={fieldClass}
                >
                  <option value="exa">Exa</option>
                  <option value="tavily">Tavily</option>
                  <option value="stub">Offline stub</option>
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>Tagline</span>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className={fieldClass}
              />
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-field border border-line bg-paper p-3.5">
              <input
                type="checkbox"
                checked={approvalRequired}
                onChange={(e) => setApprovalRequired(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-sea"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-semibold text-ink">
                  Require review approval for agent &amp; import changes
                </span>
                <span className="text-xs text-ink-2">
                  Off by default. When off, AI enrichments and imports commit
                  immediately (with full revision &amp; audit history). Turn on
                  to stage agent changes in the Review Queue first.
                </span>
              </span>
            </label>

            {savedBanner && (
              <p
                role="status"
                className="m-0 rounded-field border border-leaf-line bg-leaf-tint px-3 py-2 text-xs font-medium text-leaf-ink"
              >
                {savedBanner}
              </p>
            )}

            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save instance settings'}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="flex flex-col gap-5 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <Eyebrow>Household &amp; team members</Eyebrow>
              <h2 className="m-0 mt-1 font-display text-xl font-bold">
                Users ({users.length})
              </h2>
            </div>
            {user && (
              <div className="flex items-center gap-3">
                <span className="text-xs text-ink-2">
                  Signed in as{' '}
                  <strong>{user.name ?? user.email ?? user.id}</strong>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onLogout}
                >
                  Sign out
                </Button>
              </div>
            )}
          </div>

          <div className="divide-y divide-line rounded-field border border-line bg-paper">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="flex flex-col">
                  <span className="font-semibold text-ink">
                    {u.name ?? u.email}
                  </span>
                  <span className="font-mono text-xs text-ink-2">
                    {u.email} · {u.role}
                    {u.pending ? ' · invite pending' : ''}
                    {u.disabled ? ' · disabled' : ''}
                  </span>
                </div>
                {isOwnerOrAdmin && u.id !== user?.id && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onToggleDisabled(u.id, !u.disabled)}
                  >
                    {u.disabled ? 'Re-enable' : 'Disable'}
                  </Button>
                )}
              </div>
            ))}
            {users.length === 0 && (
              <p className="m-0 px-4 py-3 text-sm text-ink-2">
                No users created yet.
              </p>
            )}
          </div>

          {isOwnerOrAdmin && (
            <form
              onSubmit={onCreateOrInviteUser}
              className="flex flex-col gap-4 border-t border-line pt-4"
            >
              <Eyebrow>Add or invite someone</Eyebrow>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className={fieldLabelClass}>Name</span>
                  <input
                    type="text"
                    required
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Alex Herrington"
                    className={fieldClass}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={fieldLabelClass}>Email</span>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="alex@example.com"
                    className={fieldClass}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={fieldLabelClass}>Role</span>
                  <select
                    value={inviteRole}
                    onChange={(e) =>
                      setInviteRole(
                        e.target.value as 'member' | 'owner' | 'viewer',
                      )
                    }
                    className={fieldClass}
                  >
                    <option value="member">Member (edit &amp; log)</option>
                    <option value="owner">Owner (full admin)</option>
                    <option value="viewer">Viewer (read-only)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className={fieldLabelClass}>
                    Initial password (leave blank for invite link)
                  </span>
                  <input
                    type="password"
                    minLength={8}
                    value={invitePassword}
                    onChange={(e) => setInvitePassword(e.target.value)}
                    placeholder="Optional"
                    className={fieldClass}
                  />
                </label>
              </div>

              {inviteError && (
                <p
                  role="alert"
                  className="m-0 rounded-field border border-clay-line bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink"
                >
                  {inviteError}
                </p>
              )}

              {inviteLink && (
                <div className="rounded-field border border-sea/30 bg-sea-tint p-3 text-xs text-ink">
                  <div className="font-semibold">
                    Share this one-time invite link:
                  </div>
                  <code className="mt-1 block break-all font-mono text-xs">
                    {inviteLink}
                  </code>
                </div>
              )}

              <div>
                <Button type="submit" variant="secondary" disabled={inviting}>
                  {inviting
                    ? 'Creating…'
                    : invitePassword.trim()
                      ? 'Create user'
                      : 'Create invite link'}
                </Button>
              </div>
            </form>
          )}
        </Card>
      </PageMain>
    </AppShell>
  )
}
