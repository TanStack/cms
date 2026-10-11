import { useEffect, useState } from 'react'
import { BaseLayout } from './ui'

export function AuthForm({
  mode,
  returnTo = '/',
}: {
  mode: 'setup' | 'login' | 'invite'
  returnTo?: string
}) {
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const title =
    mode === 'setup'
      ? 'Set up your owner account'
      : mode === 'invite'
        ? 'Accept your invitation'
        : 'Sign in to your shop'
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)
    const form = new FormData(event.currentTarget)
    if (mode !== 'login' && form.get('password') !== form.get('confirmation')) {
      setError('Passwords do not match.')
      setBusy(false)
      return
    }
    try {
      const response = await fetch(`/api/base-auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...Object.fromEntries(form), returnTo }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      window.location.assign(data.redirect)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to sign in.')
      setBusy(false)
    }
  }
  return (
    <BaseLayout>
      <div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
        <h1>{title}</h1>
        {mode === 'setup' && (
          <p>
            Create the administrator for this appliance. Your account is stored
            on this machine.
          </p>
        )}
        <form method="post" onSubmit={(e) => void submit(e)}>
          {mode === 'setup' && (
            <label>
              Name
              <input name="name" autoComplete="name" maxLength={100} required />
            </label>
          )}
          {mode !== 'invite' && (
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="username"
                maxLength={254}
                required
              />
            </label>
          )}
          {mode === 'invite' && (
            <label>
              Invitation token
              <input name="token" autoComplete="off" maxLength={200} required />
            </label>
          )}
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={
                mode === 'login' ? 'current-password' : 'new-password'
              }
              minLength={8}
              maxLength={200}
              required
            />
          </label>
          {mode !== 'login' && (
            <label>
              Confirm password
              <input
                name="confirmation"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={200}
                required
              />
            </label>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button disabled={busy || !hydrated}>
            {busy
              ? 'Working…'
              : mode === 'setup'
                ? 'Create owner account'
                : mode === 'invite'
                  ? 'Set password and sign in'
                  : 'Sign in'}
          </button>
        </form>
        {mode === 'login' && (
          <p>
            <a href="/accept-invite">Have an invitation?</a>
          </p>
        )}
      </div>
    </BaseLayout>
  )
}
