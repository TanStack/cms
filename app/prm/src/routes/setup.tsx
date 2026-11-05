import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { OnboardingWizard } from '@tanstack/react-onboarding'
import { usePrmInstance } from '../instance-context'
import { Eyebrow } from '../components/ui'
import { prmAccountSetup } from '../onboarding/account-setup'
import onboardingCss from '../onboarding/onboarding.css?url'

export const Route = createFileRoute('/setup')({
  head: () => ({
    links: [{ rel: 'stylesheet', href: onboardingCss }],
  }),
  component: SetupPage,
})

function SetupPage() {
  const instance = usePrmInstance()
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])

  if (!hydrated) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-paper text-ink">
        <p className="text-sm text-ink-2">Loading setup…</p>
      </main>
    )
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
        </div>

        <div className="rounded-[18px] border border-line bg-paper-2 p-6 shadow-[0_18px_50px_rgba(28,25,20,0.08)]">
          <OnboardingWizard
            flow={prmAccountSetup}
            options={{
              initialValues: {
                instanceName: instance.name || 'My PRM',
              },
              submits: {
                'prm.createOwner': async (values) => {
                  const res = await fetch('/api/prm-auth/setup', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      instanceName: String(values.instanceName ?? ''),
                      name: String(values.name ?? ''),
                      email: String(values.email ?? ''),
                      password: String(values.password ?? ''),
                    }),
                  })
                  const body = (await res.json()) as {
                    redirect?: string
                    error?: string
                  }
                  if (!res.ok) {
                    throw new Error(body.error ?? 'Could not complete setup.')
                  }
                  window.location.assign(body.redirect ?? '/')
                },
              },
            }}
          />
        </div>
      </div>
    </main>
  )
}
