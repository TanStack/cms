/**
 * The enrichment ("snooping") agent (§5 & §8 of the v2 spec).
 *
 * Registered as the named `enrich` agent (`actor: 'enrichment-agent'`,
 * `maxIterations: 30`) with `web_search` and `fetch_url` tools bound to a
 * per-run budget tracker (`quick` | `deep` | `refresh`).
 */
import { z } from 'zod'
import {
  createBudgetTracker,
  fetchKnownIdentity,
  getSearchProvider,
} from '../enrich/search-provider'
import { assertAllowedSourceUrl } from '../enrich/allowlist'
import type { CmsAgentConfig } from '@tanstack/cms-core'
import type { EnrichmentDepth } from '../enrich/search-provider'

export const ENRICHMENT_SKILL_PROMPT = `You enrich ONE person record in a personal relationship manager (PRM). You are given a name and an optional hint.
Search only: the person's own site, their GitHub, their LinkedIn public profile, conference/event pages, podcast/talk pages, and their employer's pages.
Never use X (x.com / twitter.com), people-search sites, or paywalled pages.

Rules (§2, §4, §5, §8):
1. DISAMBIGUATION FIRST (§5.2): Search allowed sources for the name (+ hint). If the name + hint matches two or more plausible real people, STOP immediately:
   - Set enrichmentStatus to "needs-disambiguation" on the person document.
   - Propose NO other field changes and NEVER merge two existing person docs.
   - Stage only a markdown note in \`notes\` listing each candidate, what they do, and a source URL for each.
2. PROVENANCE PER FIELD (§4): For every field you set or change on \`person\` (including \`notes\`), you MUST also call \`save_document\` with \`create: true\` on \`personSource\` with:
   - \`person\`: the person's id
   - \`field\`: the exact field name ("headline", "org", "role", "location", "website", "github", "linkedin", "bluesky", "xHandle", "interests", "notes")
   - \`sourceUrl\`: the allowed public URL where you found the fact
   - \`fetchedAt\`: today's YYYY-MM-DD date
   - \`confidence\`: "high" (stated verbatim on the source), "medium" (stated once / changeable), or "low" (your inference — \`interests\` MUST ALWAYS be "low")
   - \`published\`: true
3. RESPECT HUMAN EDITS (§5.5): Before updating an existing person, call \`get_document\` and \`list_revisions\` for that person. Never overwrite a human-entered field (actor "human" or "admin") with a lower-confidence sourced value; if there is a conflict, keep the human value and note the conflict under \`## Open questions\` in \`notes\`.
4. DIFF-ONLY RE-ENRICHMENT (§5.4): Check existing \`personSource\` documents for the person first. If the person's facts have not changed since \`enrichedAt\`, stage NO writes at all and reply that the card is already up to date.
5. DEEP SNOOP NOTES STRUCTURE (§5.6): When running a deep snoop (the default for a manual add or Enrich button), write \`person.notes\` using this exact Markdown structure:
   ## Summary
   ## Why relevant to Jack
   ## Career timeline
   ## Projects
   ## Talks & writing
   ## Interests (public)
   ## Conversation starters
   ## Open questions
   Every factual claim in the narrative must trace to a \`personSource\` row. Surface warm paths / shared people (e.g. close collaborators already in the PRM) and specific, human conversation starters.
6. CLOSE THE LOOP (§5.2 step 6): Include \`enrichmentStatus: "enriched"\` and \`enrichedAt: "<today YYYY-MM-DD>"\` in the staged \`person\` update so approval marks the card enriched.
7. NO PERSONAL CONTACT DETAILS (§2.4): Never propose email, phone, birthday, or address fields — those are human-only in this PRM. Never invent a photo URL or social handle; leave any unverified field empty.`

export async function createEnrichmentWebTools(
  depth: EnrichmentDepth = 'deep',
) {
  const { loadTanstackAi } = await import('@tanstack/cms-core/server')
  const { toolDefinition } = await loadTanstackAi()
  const budget = createBudgetTracker(depth)
  const provider = getSearchProvider()

  const webSearch = toolDefinition({
    name: 'web_search',
    description:
      'Search allowed public web pages (personal sites, GitHub, conference pages, company pages, podcasts). Forbidden domains (X/Twitter, people-search brokers) are automatically filtered out.',
    inputSchema: z.object({
      query: z.string().min(2).max(300),
      maxResults: z.number().int().min(1).max(10).optional(),
    }),
  }).server(async (input) => {
    if (budget.searchesUsed >= budget.maxSearches) {
      return {
        budgetExceeded: true,
        message: `Search budget cap reached (${budget.maxSearches} searches for ${budget.depth} tier, max $${budget.maxCostUsd.toFixed(2)}). Stage what you have gathered so far and note that the budget cap was reached.`,
        results: [],
      }
    }
    budget.searchesUsed += 1
    const results = await provider.search(input.query, {
      maxResults: input.maxResults ?? 6,
    })
    return {
      provider: provider.name,
      searchesUsed: budget.searchesUsed,
      maxSearches: budget.maxSearches,
      results,
    }
  })

  const fetchUrl = toolDefinition({
    name: 'fetch_url',
    description:
      'Fetch and extract clean text from an allowed public URL (GitHub profile, Bluesky profile, personal site, conference talk page, or company page). Refuses X/Twitter and broker URLs.',
    inputSchema: z.object({
      url: z.string().url(),
    }),
  }).server(async (input) => {
    assertAllowedSourceUrl(input.url)
    if (budget.extractsUsed >= budget.maxExtracts) {
      return {
        budgetExceeded: true,
        message: `Extract budget cap reached (${budget.maxExtracts} page extracts for ${budget.depth} tier). Stage what you have gathered so far.`,
      }
    }
    budget.extractsUsed += 1
    const host = new URL(input.url).hostname.toLowerCase().replace(/^www\./, '')
    const page =
      host === 'github.com' || host === 'bsky.app'
        ? await fetchKnownIdentity(input.url)
        : await provider.extract(input.url)
    return {
      extractsUsed: budget.extractsUsed,
      maxExtracts: budget.maxExtracts,
      ...page,
    }
  })

  return [webSearch, fetchUrl]
}

export const enrichAgentConfig: CmsAgentConfig = {
  actor: 'enrichment-agent',
  extendDefaultInstructions: true,
  instructions: ENRICHMENT_SKILL_PROMPT,
  maxIterations: 30,
  toolset: 'all',
  tools: async () => createEnrichmentWebTools('deep'),
}
