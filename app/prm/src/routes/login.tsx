import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { usePrmInstance } from '../instance-context'
import {
  Button,
  Card,
  Eyebrow,
  fieldClass,
  fieldLabelClass,
} from '../components/ui'

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>) => ({
    returnTo: typeof search.returnTo === 'string' ? search.returnTo : '/',
  }),
  component: LoginPage,
})

function LoginPage() {
  const { returnTo } = Route.useSearch()
  const instance = usePrmInstance()
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/prm-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnTo }),
      })
      const body = (await res.json()) as { redirect?: string; error?: string }
      if (!res.ok) {
        setError(body.error ?? 'Email or password is incorrect.')
        setBusy(false)
        return
      }
      window.location.assign(body.redirect ?? '/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.')
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-paper px-4 py-10 text-ink">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 flex flex-col gap-2">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-ink font-display text-[13px] font-extrabold text-paper">
              PRM
            </span>
            <Eyebrow>{instance.name}</Eyebrow>
          </div>
          <h1 className="m-0 font-display text-3xl leading-9 font-bold tracking-[-0.5px]">
            Sign in.
          </h1>
          <p className="m-0 text-sm leading-5 text-ink-2">
            {instance.tagline}
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>Email</span>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className={fieldClass}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>Password</span>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
              />
            </label>

            {error && (
              <p
                role="alert"
                className="m-0 rounded-field border border-clay-line bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink"
              >
                {error}
              </p>
            )}

            <Button
              type="submit"
              variant="primary"
              disabled={busy || !hydrated}
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  )
}
