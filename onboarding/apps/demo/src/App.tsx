import { useMemo, useState } from 'react'
import { OnboardingWizard, registerControlUI } from '@tanstack/onboarding-react'
import { accountSetup, mergedDemo, productSetup } from './flows'
import { TeamPicker } from './TeamPicker'
import { createDemoProvider } from './provider'

registerControlUI('sports.teamPicker', TeamPicker)

type Mode = 'account' | 'product' | 'merged'

const AUTH_SEED = {
  auth: {
    email: 'jack@example.com',
    givenName: 'Jack',
    familyName: 'Herrington',
  },
}

export function App() {
  const [mode, setMode] = useState<Mode>('account')
  const [accountDone, setAccountDone] = useState(false)
  const [productDone, setProductDone] = useState(false)
  const [log, setLog] = useState<string>('Ready.')
  const provider = useMemo(() => createDemoProvider(), [])

  const flow =
    mode === 'account'
      ? accountSetup
      : mode === 'product'
        ? productSetup
        : mergedDemo

  return (
    <div className="shell">
      <div className="atmosphere" aria-hidden="true" />
      <header className="top">
        <div className="brand">
          <span className="mark">TS</span>
          <div>
            <p className="eyebrow">TanStack Onboarding</p>
            <h1>Demo workshop</h1>
          </div>
        </div>
        <p className="lede">
          Account setup and product setup as separate flows — or merged with
          namespaced validation. Optional scripted LLM drive for interests.
        </p>
      </header>

      <nav className="modes" aria-label="Flow mode">
        {(
          [
            ['account', 'Account setup'],
            ['product', 'Product setup'],
            ['merged', 'Merged sections'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={mode === id ? 'mode on' : 'mode'}
            onClick={() => setMode(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      <p className="status" role="status">
        {log}
        {accountDone ? ' · account complete' : ''}
        {productDone ? ' · product complete' : ''}
      </p>

      <main className="stage">
        <OnboardingWizard
          key={flow.id}
          flow={flow}
          provider={provider}
          options={{
            seedContext: AUTH_SEED,
            submits: {
              'demo.createAccount': async (values) => {
                setLog(`Created account for ${String(values.email)}`)
                setAccountDone(true)
              },
            },
            onComplete: async (values) => {
              if (flow.kind === 'product' || mode === 'merged') {
                setProductDone(true)
              }
              setLog(`Completed ${flow.id}: ${JSON.stringify(values)}`)
            },
          }}
          renderComplete={(machine) => (
            <div className="done">
              <h2>Flow complete</h2>
              <pre>{JSON.stringify(machine.values, null, 2)}</pre>
              <button type="button" onClick={() => machine.reset()}>
                Reset flow
              </button>
            </div>
          )}
        />
      </main>
    </div>
  )
}
