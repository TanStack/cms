/**
 * Durable async event handlers for the CRM (§5.1 & §5.4).
 *
 * 1. `person-created-enrich`: fires post-commit on `document.created` for the
 *    `person` collection. Gated to human-created documents with
 *    `enrichmentStatus === 'new'` (and without `seed` / `import` actors) so
 *    bulk imports and seeds never trigger unsolicited web spend.
 * 2. `monthly-stale-refresh`: fires on cron `0 9 1 * *` (9am on the 1st of
 *    each month) to run diff-only refresh enrichment for people enriched >30
 *    days ago.
 */
import { defineEventHandler } from '@tanstack/cms-core'

const HUMAN_ACTORS = new Set(['human', 'admin', 'editor', 'author'])

export function isHumanCreatedNewPerson(event: {
  actor?: string
  payload?: unknown
  after?: Record<string, unknown> | null
}): boolean {
  const actor = event.actor ?? ''
  if (!HUMAN_ACTORS.has(actor)) return false
  const doc =
    event.after ??
    (event.payload && typeof event.payload === 'object'
      ? (event.payload as Record<string, unknown>)
      : null)
  const status = doc?.enrichmentStatus
  return status === 'new' || status === undefined
}

export const personCreatedEnrichHandler = defineEventHandler({
  id: 'crm:person-created-enrich',
  on: 'document.created',
  collection: 'person',
  run: async ({ event }) => {
    if (!isHumanCreatedNewPerson(event)) return
    // Only auto-run when a text adapter & search key are configured or mocked
    if (!process.env.ANTHROPIC_API_KEY && !process.env.CRM_AUTO_ENRICH) return
    const personId = event.documentId
    if (!personId) return
    const payload =
      event.payload && typeof event.payload === 'object'
        ? (event.payload as Record<string, unknown>)
        : {}
    const name = String(payload.name ?? personId)
    const headline = String(payload.headline ?? '')
    // Server-only modules are imported lazily: this file is reachable from the
    // client bundle (router.tsx -> cms.config.ts), and a static import of
    // @tanstack/cms-core/server pulls node:async_hooks into the browser.
    const { runAgent } = await import('@tanstack/cms-api')
    const { systemContext } = await import('@tanstack/cms-core/server')
    await runAgent(
      'enrich',
      [
        {
          role: 'user',
          content: `Deep-snoop enrich person "${name}" (id: "${personId}"${headline ? `, hint: "${headline}"` : ''}). Stage all field updates and personSource provenance rows for review.`,
        },
      ],
      { access: systemContext('crm: event-driven person enrichment') },
    )
  },
})

export const monthlyStaleRefreshHandler = defineEventHandler({
  id: 'crm:monthly-stale-refresh',
  on: 'cron',
  schedule: '0 9 1 * *',
  run: async ({ cms }) => {
    const items = await cms.listDocuments('person', { limit: 100 })
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10)
    const stale = items.filter((doc) => {
      const enrichedAt = String(doc.enrichedAt ?? '')
      return enrichedAt !== '' && enrichedAt < cutoff
    })
    if (stale.length === 0) return
    if (!process.env.ANTHROPIC_API_KEY && !process.env.CRM_AUTO_ENRICH) return
    // Server-only modules are imported lazily: this file is reachable from the
    // client bundle (router.tsx -> cms.config.ts), and a static import of
    // @tanstack/cms-core/server pulls node:async_hooks into the browser.
    const { runAgent } = await import('@tanstack/cms-api')
    const { systemContext } = await import('@tanstack/cms-core/server')
    for (const doc of stale.slice(0, 5)) {
      const id = String(doc.id ?? '')
      await runAgent(
        'enrich',
        [
          {
            role: 'user',
            content: `Refresh-tier diff-only re-enrichment for "${String(doc.name ?? id)}" (id: "${id}", last enriched ${String(doc.enrichedAt)}). Stage ONLY changed fields and new personSource rows.`,
          },
        ],
        {
          access: systemContext('crm: monthly stale-refresh enrichment', {
            actor: 'scheduler',
          }),
        },
      )
    }
  },
})

export const crmEventHandlers = [
  personCreatedEnrichHandler,
  monthlyStaleRefreshHandler,
]
