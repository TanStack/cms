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

export const Route = createFileRoute('/setup')({
  component: SetupPage,
})

function SetupPage() {
  const instance = usePrmInstance()
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])
  const [instanceName, setInstanceName] = useState(instance.name || 'My PRM')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/prm-auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instanceName, name, email, password }),
      })
      const body = (await res.json()) as { redirect?: string; error?: string }
      if (!res.ok) {
        setError(body.error ?? 'Could not complete setup.')
        setBusy(false)
        return
      }
      window.location.assign(body.redirect ?? '/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.')
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-paper px-4 py-10 text-ink">
      <div className="w-full max-w-[440px]">
        <div className="mb-6 flex flex-col gap-2">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-ink font-display text-[13px] font-extrabold text-paper">
              PRM
            </span>
            <Eyebrow>First-run setup</Eyebrow>
          </div>
          <h1 className="m-0 font-display text-3xl leading-9 font-bold tracking-[-0.5px]">
            Set up your PRM.
          </h1>
          <p className="m-0 text-sm leading-5 text-ink-2">
            Create the owner account for this Personal Relationship Manager. You
            can invite family or teammates afterwards from Settings.
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>Instance name</span>
              <input
                type="text"
                required
                value={instanceName}
                onChange={(e) => setInstanceName(e.target.value)}
                placeholder="Jack Herrington's PRM"
                className={fieldClass}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>Your name</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jack Herrington"
                className={fieldClass}
              />
            </label>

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
              <span className={fieldLabelClass}>
                Password (8+ characters)
              </span>
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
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
              {busy ? 'Creating owner account…' : 'Create owner account'}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  )
}
