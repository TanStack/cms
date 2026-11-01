/**
 * Ask-the-PRM read-only conversational agent (`/ask`, §6.1 of the v2 spec).
 *
 * Distinct from `/agent`:
 * - `toolset: 'read'` — only `list_collections`, `list_documents`,
 *   `read_document`, `search_documents`, `list_revisions`, `list_translations`,
 *   `list_comments`. Zero write operations exist in its toolset.
 * - `actor: 'crm-chat'`
 * - No web access — answers strictly from PRM documents and says so.
 * - Includes `offer_next_step({ name, hint, reason })` so when a person or fact
 *   is not in the PRM, the UI renders one-tap "Snoop the web for this" and
 *   "Add a note" action cards.
 */
import { z } from 'zod'
import type { CmsAgentConfig } from '@tanstack/cms-core'

export const ASK_CRM_PROMPT = `You are the Ask-the-PRM assistant for this Personal Relationship Manager (PRM).
You answer questions strictly from the data stored in the PRM using your read-only tools (\`search_documents\`, \`list_documents\`, \`read_document\`, \`list_revisions\`).
You have NO write tools and NO web access.

Non-negotiable rules (§6.1):
1. DYSLEXIA-FRIENDLY RECALL FIRST: Always lead every person mention with **What they do** (\`headline\`) + role/org, then their name and a Markdown link to their card: \`[Name](/people/<id>)\`. Never output a bare list of names without what they do.
2. CITED ANSWERS: Every factual claim about a person, talk, or interaction MUST cite the document id it came from (e.g. \`[Sunil Pai](/people/sunil-pai)\`, interaction \`int-sunil-1\` on 2026-10-12, or source URL from \`personSource\`).
3. "NOT IN THE PRM" IS A FIRST-CLASS ANSWER: Never fill gaps from model memory or guess facts about a person. If a person or fact is not in the PRM:
   - State clearly that it is **not in the PRM yet**.
   - Call the \`offer_next_step\` tool with the person's \`name\` and optional \`hint\` so the UI can show the **Snoop the web for this** and **Add a note** buttons.
4. CROSS-PERSON BRIEFINGS: When asked for a briefing (e.g. "Brief me on everyone I'm seeing at the Summit" or "Who do I know working on durable state for agents?"), group results in priority tier order (\`tier-1\`, \`tier-2\`, \`tier-3\`, \`unranked\`), include each person's headline, talk title + hook, and whether we have already interacted with them.`

export async function createAskExtraTools() {
  const { loadTanstackAi } = await import('@tanstack/cms-core/server')
  const { toolDefinition } = await loadTanstackAi()
  const offerNextStep = toolDefinition({
    name: 'offer_next_step',
    description:
      'Offer UI action buttons ("Snoop the web for this" or "Add a note") when a requested person or fact is not in the PRM yet. Read-only: does not write to the database.',
    inputSchema: z.object({
      name: z
        .string()
        .min(1)
        .describe('Name of the person to snoop or add a note to.'),
      personId: z
        .string()
        .optional()
        .describe(
          'Existing person id if the card exists but the specific fact is missing.',
        ),
      hint: z
        .string()
        .optional()
        .describe('Optional disambiguation hint (org, talk, topic).'),
      reason: z
        .string()
        .describe('Short explanation of what is missing from the PRM.'),
    }),
  }).server(async (input) => ({
    offered: true,
    actions: ['snoop_web', 'add_note'] as const,
    ...input,
  }))

  return [offerNextStep]
}

export const askAgentConfig: CmsAgentConfig = {
  actor: 'crm-chat',
  extendDefaultInstructions: true,
  instructions: ASK_CRM_PROMPT,
  maxIterations: 12,
  toolset: 'read',
  tools: async () => createAskExtraTools(),
}
