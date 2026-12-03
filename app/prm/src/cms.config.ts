/**
 * Personal Relationship Manager (PRM) — `cms.config.ts`.
 *
 * Deployable multi-user personal, team, and family PRM:
 * - Stores all instance settings (`prm.json`), secrets (`secrets.env`), SQLite
 *   database (`cms.db`), and uploads (`uploads/`) inside a single data directory
 * - DB-backed multi-user auth (`owner`, `member`, `viewer`) via `createDbAuth`
 * - Owner direct, agent review (`ownerDirectAgentReview`): people who may publish
 *   commit their own saves; agent writes stage in the review queue, or are
 *   auto-approved when `instance.approvalRequired` is off
 * - Two named conversational agents alongside `/agent`:
 *   - `enrich` (`actor: 'enrichment-agent'`, deep-snoop web tools, 30 iterations)
 *   - `ask` (`actor: 'crm-chat'`, read-only toolset, cited answers)
 * - Hosted MCP (`/api/mcp`) with `requireAuth: true`
 */
import { createServerOnlyFn } from '@tanstack/react-start'
import { defineCms, PERMISSIONS } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { seed } from './seed'
import { importPeopleOp } from './ops/import-people'
import { enrichAgentConfig, ENRICHMENT_SKILL_PROMPT } from './agents/enrich'
import { askAgentConfig } from './agents/ask'
import { crmEventHandlers } from './events'
import { definition } from './cms.definition'
import { ownerDirectAgentReview } from './document-state'

const resolveServerDataDir = createServerOnlyFn(async () => {
  const { resolvePrmDataDir } = await import('./instance.server')
  return resolvePrmDataDir()
})

let initialDataDir: string | undefined
if (typeof process !== 'undefined' && process.versions?.node) {
  try {
    initialDataDir =
      process.env.PRM_DATA_DIR || process.env.CMS_DATA_DIR || undefined
  } catch {
    initialDataDir = undefined
  }
}

export const cms = defineCms(definition, {
  storage: createPgliteStorage,
  ...(initialDataDir ? { dataDir: initialDataDir } : {}),
  blockTypes: [],
  ops: [importPeopleOp],
  eventHandlers: crmEventHandlers,
  seed,
  documentState: ownerDirectAgentReview({
    autoApprove: createServerOnlyFn(async () => {
      await resolveServerDataDir()
      const { getPrmInstanceSettings } = await import('./instance.server')
      return !getPrmInstanceSettings().approvalRequired
    }),
  }),
  auth: {
    defaultRole: 'member',
    getUser: createServerOnlyFn(async ({ request }) => {
      const { dbUser } = await import('./auth.server')
      return dbUser(request)
    }),
  },
  roles: {
    viewer: ['content.read'],
    'agent-reader': ['content.read', 'agent.use'],
    author: ['content.read', 'content.write', 'media.upload', 'agent.use'],
    member: [
      'content.read',
      'content.write',
      'content.publish',
      'content.delete',
      'review.decide',
      'media.upload',
      'media.delete',
      'agent.use',
    ],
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
    owner: PERMISSIONS,
    admin: PERMISSIONS,
  },
  mcp: {
    requireAuth: true,
    apiKeyRole: 'author',
    keys: [
      {
        key: () =>
          process.env.PRM_MCP_READ_KEY ??
          process.env.CRM_MCP_READ_KEY ??
          'crm-read-only-dev-key',
        role: 'agent-reader',
        label: 'prm-readonly',
      },
      {
        key: () =>
          process.env.PRM_MCP_KEY ??
          process.env.CRM_MCP_KEY ??
          process.env.CMS_MCP_API_KEY ??
          'crm-write-dev-key',
        role: 'author',
        label: 'prm-agent',
      },
    ],
  },
  ai: {
    // Server-only: dynamic import keeps @tanstack/ai out of the client bundle
    // this isomorphic config is pulled into (see textAdapter below).
    runtime: async () => (await import('@tanstack/cms-core/ai')).aiRuntime(),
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
    name: 'Who Does What',
    tagline:
      'Recall people by what they do — for you, your team, or your family.',
    tokens: {
      bg: '#faf8f2',
      fg: '#111111',
      'font-body': 'Inter, ui-sans-serif, system-ui, sans-serif',
    },
    fontLinks: [
      'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,600;12..96,700;12..96,800&family=IBM+Plex+Mono:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap',
    ],
  },
})
