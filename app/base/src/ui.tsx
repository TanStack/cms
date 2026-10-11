import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useCmsAuth } from '@tanstack/cms-ui-react'
import type { TrendsResult } from './trends'

export function BaseHeader() {
  const auth = useCmsAuth()
  const [error, setError] = useState('')
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => setHydrated(true), [])
  async function logout() {
    try {
      const res = await fetch('/api/base-auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (!res.ok) throw new Error('Unable to sign out. Please try again.')
      window.location.assign('/login')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to sign out.')
    }
  }
  return (
    <header className="base-header">
      <a href="/">
        <strong>TanStack Base</strong>
      </a>
      {auth.isAuthenticated && (
        <>
          <nav aria-label="Base navigation">
            <a href="/">Shop</a>
            <a href="/agent">Agent</a>
            <a href="/content">Content</a>
            <a href="/review">Review</a>
            <a href="/interfaces">Pages & reports</a>
            {auth.isAdmin && <a href="/collections">Collections</a>}
            {auth.isAdmin && <a href="/settings">Settings</a>}
          </nav>
          <span>
            {auth.user?.name ?? auth.user?.email} · {auth.role}
          </span>
          <button disabled={!hydrated} onClick={() => void logout()}>
            Sign out
          </button>
        </>
      )}
      {error && <span role="alert">{error}</span>}
    </header>
  )
}
export function BaseLayout({ children }: { children: ReactNode }) {
  return <main className="base">{children}</main>
}
export const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    cents / 100,
  )
export function ReportView({ result }: { result: TrendsResult }) {
  return (
    <section aria-label="Trends report">
      <p className="muted">
        {result.period.start} – {result.period.end} · baseline starts{' '}
        {result.period.baselineStart}
      </p>
      <div className="grid">
        <div className="card">
          <h3>Revenue</h3>
          <strong>{money(result.revenueCents)}</strong>
        </div>
        <div className="card">
          <h3>Receipts</h3>
          <strong>{result.receipts}</strong>
        </div>
        <div className="card">
          <h3>Low stock</h3>
          <strong>
            {result.lowStock.length}{' '}
            {result.lowStock.length === 1 ? 'lot' : 'lots'}
          </strong>
        </div>
      </div>
      <div className="card">
        <h2>Product trends</h2>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Units</th>
                <th>Revenue</th>
                <th>Baseline/day</th>
                <th>Recent/day</th>
                <th>Trend</th>
              </tr>
            </thead>
            <tbody>
              {result.products.map((p) => (
                <tr
                  key={p.id}
                  className={p.status === 'increase' ? 'highlight' : ''}
                >
                  <td>{p.name}</td>
                  <td>{p.units}</td>
                  <td>{money(p.revenueCents)}</td>
                  <td>{p.baselineDaily.toFixed(1)}</td>
                  <td>{p.recentDaily.toFixed(1)}</td>
                  <td>
                    {p.status === 'increase'
                      ? `Anomaly: +${p.changePercent}%`
                      : p.changePercent !== null
                        ? `${p.changePercent}%`
                        : p.status === 'zero-baseline'
                          ? 'No baseline sales'
                          : 'Insufficient history'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="grid">
        <div className="card">
          <h2>Reorder soon</h2>
          {result.lowStock.length ? (
            result.lowStock.map((i) => (
              <p key={i.name}>
                {i.name}: {i.quantity} {i.unit} (reorder at {i.reorderThreshold}
                )
              </p>
            ))
          ) : (
            <p>No low-stock lots.</p>
          )}
        </div>
        <div className="card">
          <h2>Drink and pastry pairings</h2>
          {result.pairings.length ? (
            result.pairings.map((p) => (
              <p key={`${p.drink}:${p.pastry}`}>
                {p.drink} + {p.pastry}: {p.receipts} receipts
              </p>
            ))
          ) : (
            <p>No pairings in this report.</p>
          )}
        </div>
      </div>
      {result.notes.map((note) => (
        <p className="muted" key={note}>
          {note}
        </p>
      ))}
    </section>
  )
}
