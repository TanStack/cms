import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  closeStore,
  commitDocument,
  listPending,
  seedContent,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { runAgent } from '@tanstack/cms-api'

// Load examples/crm/.env.local
const envPath = join(import.meta.dirname, '../.env.local')
for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m) {
    process.env[m[1]!] = m[2]!.replace(/^['"]|['"]$/g, '')
  }
}

async function main() {
  await import('../src/cms.config')
  await seedContent()

  console.log('1. Creating minimal person card: Sunil Pai (id: sunil-pai)...')
  await commitDocument(
    'person',
    'sunil-pai',
    {
      name: 'Sunil Pai',
      headline: 'Pending enrichment — added by hand',
      tier: 'tier-1',
      tags: ['summit-2026', 'tier-1'],
      enrichmentStatus: 'new',
      published: true,
    },
    { actor: 'human', summary: 'Manual add: Sunil Pai' },
  )

  console.log(
    '2. Running live deep-snoop enrichment (Anthropic + Exa + GitHub API)...',
  )
  const started = Date.now()
  const res = await runAgent(
    'enrich',
    [
      {
        role: 'user',
        content:
          'Deep-snoop enrich "Sunil Pai" (id: "sunil-pai"). He is a systems/frontend engineer in London known for PartyKit and Cloudflare. Search public sources, fetch his GitHub profile (https://github.com/threepointone) and talks/podcasts (including Chats with Kent C. Dodds), update the person document "sunil-pai" with all structured fields and the full §5.6 Markdown notes structure, and create personSource rows for each field you set.',
      },
    ],
    {
      includeToolResults: true,
      access: systemContext('crm: snoop-sunil enrichment script'),
    },
  )
  const elapsed = ((Date.now() - started) / 1000).toFixed(1)

  console.log(`\n=== Agent Reply (${elapsed}s) ===\n${res.reply}\n`)
  console.log(
    `=== Tool Calls (${res.toolResults?.length ?? 0}) ===`,
    (res.toolResults ?? []).map((t) => `${t.name} (${t.status})`),
  )

  const pending = await listPending()
  console.log(`\n=== Staged in /review (${pending.length} items) ===`)
  for (const p of pending) {
    console.log(`- [${p.type}] ${p.collection}/${p.docId} (actor: ${p.actor})`)
    if (p.collection === 'person' && p.docId === 'sunil-pai') {
      console.log(
        '\n--- Staged sunil-pai fields ---\n',
        JSON.stringify({ ...p.after, notes: '<see below>' }, null, 2),
      )
      console.log('\n--- Staged sunil-pai notes ---\n', p.after?.notes)
    } else if (p.collection === 'personSource') {
      console.log(
        `    field=${String(p.after?.field)} confidence=${String(p.after?.confidence)} url=${String(p.after?.sourceUrl)}`,
      )
    }
  }

  const liveDoc =
    (
      await getAs(systemContext('prm script: local maintenance'), {
        collection: 'person',
        id: 'sunil-pai',
        staged: false,
        populate: false,
      })
    )?.doc ?? null
  console.log(
    `\nLive person.enrichmentStatus before /review approval: "${String(liveDoc?.enrichmentStatus)}"`,
  )
  await closeStore()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
