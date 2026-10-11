import { createFileRoute } from '@tanstack/react-router'
import { callOp } from '@tanstack/cms-api/start'
import { BaseLayout } from '../ui'

export const Route = createFileRoute('/')({
  loader: async () =>
    (await callOp({ data: { name: 'baseDashboard', input: {} } })) as {
      shop: Record<string, unknown>
      collections: Array<{ label: string; href: string }>
      reports: Array<{ id: string; title: string }>
      interfaces: Array<{
        id: string
        title: string
        kind: string
        published: boolean
      }>
    },
  component: Home,
})
function Home() {
  const {
    shop,
    reports,
    interfaces,
    collections: navigation,
  } = Route.useLoaderData()
  return (
    <BaseLayout>
      <p className="muted">YOUR SHOP · YOUR DATA</p>
      <h1>{String(shop.name ?? 'Your coffee shop')}</h1>
      <p>
        Inventory, suppliers, and sales in one place. Start with a conversation
        or inspect the seeded shop.
      </p>
      <div className="row">
        <a className="button" href="/agent">
          {shop.onboardingComplete ? 'Open agent' : 'Set up your shop'}
        </a>
        <a href="/p/welcome">Welcome page</a>
      </div>
      <p>
        <a href="/c/inventory?view=low-stock">What is running low? →</a>
      </p>
      <h2>Your collections</h2>
      <div className="grid">
        {navigation.map((n) => (
          <a className="card" href={n.href} key={n.href}>
            <h2>{n.label}</h2>
            <p>View and manage records →</p>
          </a>
        ))}
      </div>
      <div className="card">
        <h2>Pages and dashboards</h2>
        <a href="/interfaces">Create or manage pages and reports →</a>
        {interfaces
          .filter((item) => item.published)
          .map((item) => (
            <p key={item.id}>
              <a href={`/${item.kind === 'report' ? 'r' : 'p'}/${item.id}`}>
                {item.title}
              </a>
            </p>
          ))}
      </div>
      <div className="card">
        <h2>Reports</h2>
        <p>Run trends in the agent. Save a preview through the review queue.</p>
        {reports.length ? (
          reports.map((r) => (
            <p key={r.id}>
              <a href={`/r/${r.id}`}>{r.title}</a>
            </p>
          ))
        ) : (
          <p className="muted">No approved reports yet.</p>
        )}
      </div>
    </BaseLayout>
  )
}
