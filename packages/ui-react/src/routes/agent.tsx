import { createFileRoute } from '@tanstack/react-router'
import { AdminShell, AgentChat } from '../primitives'
import { adminT } from '../lib/i18n'
import '../app-renderers'

export const Route = createFileRoute('/agent')({ component: AgentPage })
function AgentPage() {
  return (
    <AdminShell>
      <h2>{adminT('nav.agent')}</h2>
      <AgentChat
        suggestions={[
          'agent.suggestion1',
          'agent.suggestion2',
          'agent.suggestion3',
        ].map((key) =>
          adminT(
            key as
              | 'agent.suggestion1'
              | 'agent.suggestion2'
              | 'agent.suggestion3',
          ),
        )}
      />
    </AdminShell>
  )
}
