import { createFileRoute } from '@tanstack/react-router'
import { AdminShell } from '../components/admin-shell'
import { AgentChat } from '../components/agent-chat'
import { adminT } from '../lib/i18n'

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
