import { Link, createFileRoute } from '@tanstack/react-router'
import { DemoShell } from '../demo-shell'

export const Route = createFileRoute('/')({
  component: OverviewPage,
})

function OverviewPage() {
  return (
    <DemoShell status="Pick a variant to dogfood the wizard.">
      <div className="done">
        <h2>Variants</h2>
        <p>
          This Start app keeps account setup, product setup, and merged canned
          sections as separate routes so each path is easy to share and test.
          Each variant shows the source that defines it next to the live panel.
        </p>
        <ul className="overview-list">
          <li>
            <Link to="/account">Account setup</Link> — TanStack Form fields +
            submit adapter
          </li>
          <li>
            <Link to="/product">Product setup</Link> — live or scripted LLM chat
            + team picker control
          </li>
          <li>
            <Link to="/merged">Merged sections</Link> — namespaces + whole-flow
            / scoped validate
          </li>
          <li>
            <Link to="/entertainment">Entertainment</Link> — TMDB-backed taste
            setup: conditional steps, data-backed controls, shared UI/AI tools
          </li>
        </ul>
      </div>
    </DemoShell>
  )
}
