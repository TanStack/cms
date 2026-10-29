/**
 * Agentic Personal CRM — `cms.config.ts` (§3, §8, §13).
 *
 * Exercises the full TanStack CMS surface in one app:
 * - Six collections with relations + per-field provenance (`personSource`)
 * - Two named conversational agents alongside `/agent`:
 *   - `enrich` (`actor: 'enrichment-agent'`, deep-snoop web tools, 30 iterations)
 *   - `ask` (`actor: 'crm-chat'`, read-only toolset, cited answers)
 * - Hosted MCP (`/api/mcp`) with `requireAuth: true`, a read-only key mapped
 *   to `agent-reader` (`['content.read', 'agent.use']`), a write key mapped to
 *   `author`, and per-agent `mcp:<agent>` attribution via `x-cms-agent`
 * - `import_people` operation that stages speaker-map Markdown imports into `/review`
 * - Durable event handlers (`document.created` + monthly cron)
 */
import { defineCms, PERMISSIONS } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import { crmCollections } from './collections'
import { seed } from './seed'
import { importPeopleOp } from './ops/import-people'
import { enrichAgentConfig, ENRICHMENT_SKILL_PROMPT } from './agents/enrich'
import { askAgentConfig } from './agents/ask'
import { crmEventHandlers } from './events'

export const cms = defineCms({
  collections: crmCollections,
  blockTypes: [],
  ops: [importPeopleOp],
  eventHandlers: crmEventHandlers,
  seed,
  auth: createMockAuth(),
  roles: {
    viewer: ['content.read'],
    'agent-reader': ['content.read', 'agent.use'],
    author: ['content.read', 'content.write', 'media.upload', 'agent.use'],
    editor: [
      'content.read',
      'content.write',
      'content.publish',
      'content.delete',
      'review.decide',
      'media.upload',
      'media.delete',
      'agent.use',
    ],
    admin: PERMISSIONS,
  },
  mcp: {
    requireAuth: true,
    apiKeyRole: 'author',
    keys: [
      {
        key: () =>
          process.env.CRM_MCP_READ_KEY ?? 'crm-read-only-dev-key',
        role: 'agent-reader',
        label: 'crm-readonly',
      },
      {
        key: () =>
          process.env.CRM_MCP_KEY ??
          process.env.CMS_MCP_API_KEY ??
          'crm-write-dev-key',
        role: 'author',
        label: 'crm-agent',
      },
    ],
  },
  ai: {
    textAdapter: async () => {
      if (!process.env.ANTHROPIC_API_KEY) return null
      const { anthropicText } = await import('@tanstack/ai-anthropic')
      return anthropicText('claude-sonnet-4-6')
    },
    agentInstructions: ENRICHMENT_SKILL_PROMPT,
    agents: {
      enrich: enrichAgentConfig,
      ask: askAgentConfig,
    },
  },
  theme: {
    name: 'Personal CRM',
    tagline: 'Recall people by what they do — sourced, staged, and reviewed.',
  },
})
