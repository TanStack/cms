/**
 * Portable Kody package for the CRM deep-snoop enrichment skill (§14).
 *
 * Designed to run inside Kody (`npx -y @kodycodes/cli@latest execute`) or any
 * Kody-connected agent where:
 * - `kody.mcp.crm` is registered via `mcpServerAdd({ name: 'crm', url: 'https://<crm-host>/api/mcp', bearerToken: ... })`
 * - `EXA_API_KEY` is injected at the Kody network boundary as a Kody secret
 * - All proposed field changes + `personSource` rows are staged into the CRM's
 *   `/review` queue (never synced bidirectionally into Kody org memory, per §14.4).
 */
import { ENRICHMENT_SKILL_PROMPT } from '../src/agents/enrich'
import { createExaSearchProvider } from '../src/enrich/search-provider'
import { isAllowedSourceUrl, scrubPersonalContactInfo } from '../src/enrich/allowlist'

export {
  ENRICHMENT_SKILL_PROMPT,
  createExaSearchProvider,
  isAllowedSourceUrl,
  scrubPersonalContactInfo,
}

export interface KodyMcpCrmClient {
  list_documents: (input: {
    collection: string
    limit?: number
  }) => Promise<unknown>
  read_document: (input: {
    collection: string
    id: string
  }) => Promise<unknown>
  create_document: (input: {
    collection: string
    id: string
    doc: Record<string, unknown>
    instruction?: string
  }) => Promise<unknown>
  update_document: (input: {
    collection: string
    id: string
    doc: Record<string, unknown>
    instruction?: string
  }) => Promise<unknown>
}

/**
 * Build the exact `mcpServerAdd` payload to register this CRM instance in Kody
 * (§14.1). Default is the read-only key (`CRM_MCP_READ_KEY`) so every
 * Kody-connected agent can query the CRM safely.
 */
export function buildKodyMcpRegistration(options: {
  crmOrigin: string
  bearerToken: string
  name?: string
}) {
  const cleanOrigin = options.crmOrigin.replace(/\/+$/, '')
  return {
    name: options.name ?? 'crm',
    url: `${cleanOrigin}/api/mcp`,
    bearerToken: options.bearerToken,
  }
}

/**
 * Verify end-to-end connectivity from a Kody runtime by calling
 * `kody.mcp.crm.list_documents({ collection: 'person' })` (§14 verification).
 */
export async function verifyCrmThroughKody(crmMcp: KodyMcpCrmClient) {
  return crmMcp.list_documents({ collection: 'person', limit: 10 })
}
