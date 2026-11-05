import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { OnboardingWizard } from '@tanstack/react-onboarding'
import { BaseLayout } from '../ui'
import { baseAccountSetup } from '../onboarding/account-setup'
import onboardingCss from '../onboarding/onboarding.css?url'

export const Route = createFileRoute('/setup')({
  head: () => ({
    links: [{ rel: 'stylesheet', href: onboardingCss }],
  }),
  component: SetupPage,
})

function SetupPage() {
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])

  if (!hydrated) {
    return (
      <BaseLayout>
        <div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
          <p>Loading setup…</p>
        </div>
      </BaseLayout>
    )
  }

  return (
    <BaseLayout>
      <div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
        <OnboardingWizard
          flow={baseAccountSetup}
          options={{
            submits: {
              'base.createOwner': async (values) => {
                if (values.password !== values.confirmation) {
                  throw new Error('Passwords do not match.')
                }
                const response = await fetch('/api/base-auth/setup', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    name: String(values.name ?? ''),
                    email: String(values.email ?? ''),
                    password: String(values.password ?? ''),
                    confirmation: String(values.confirmation ?? ''),
                    returnTo: '/',
                  }),
                })
                const data = await response.json()
                if (!response.ok) {
                  throw new Error(
                    typeof data.error === 'string'
                      ? data.error
                      : 'Unable to create owner account.',
                  )
                }
                window.location.assign(data.redirect ?? '/')
              },
            },
          }}
        />
      </div>
    </BaseLayout>
  )
}
