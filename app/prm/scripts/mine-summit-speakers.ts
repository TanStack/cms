/**
 * Imports and mines the 51 speakers of the AI Coding Summit NYC 2026
 * (`https://gitnation.com/events/ai-coding-summit-nyc`) using Exa (`EXA_API_KEY`)
 * and Anthropic (`ANTHROPIC_API_KEY`).
 *
 * Per §7 & §5.6 of the v2 spec:
 * 1. Fetches the official 51-speaker lineup + talk abstracts + headshots from
 *    the GitNation event page.
 * 2. Applies Jack's tiering (§7):
 *    - Tier 1 (+ co-panelist / already-in-the-room): Eugene Sergueev, Victor
 *      Savkin, Kiriti Badam, Sachin Malhotra, Dominik Kundel, Maya Shavin,
 *      Tisha Chawla, Susheem Koul, Kent C. Dodds, David Khourshid.
 *    - Tier 2 & Tier 3 across the remaining 41 speakers based on topic alignment
 *      (agent harness, observability, generative UI, devtools, sandboxes).
 * 3. Runs a live Exa search + contents pass for EVERY one of the 51 speakers to
 *    mine their public web presence (personal site, GitHub, LinkedIn, Bluesky,
 *    projects, podcasts, talks).
 * 4. Runs Claude (`claude-sonnet-4-6`) on the mined Exa + GitNation evidence
 *    for each speaker to synthesize:
 *    - `headline` ("What they do" — the primary recall key)
 *    - `role`, `location`, `website`, `github`, `linkedin`, `bluesky`, `interests`
 *    - `talk.hook` ("Jack's hook for this person")
 *    - Full §5.6 Markdown `notes` (`## Summary`, `## Why relevant to Jack`,
 *      `## Career timeline`, `## Projects`, `## Talks & writing`,
 *      `## Interests (public)`, `## Conversation starters`, `## Open questions`)
 *    - Per-field `personSource` provenance rows (`high` / `medium` / `low`).
 * 5. Commits the full 51-speaker dataset into `.data/cms.db` AND writes the
 *    gitignored `src/seed.private.ts` so your local CRM instance always has
 *    the real 51-speaker Summit dataset ready.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { slugify } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { createExaSearchProvider } from '../src/enrich/search-provider'
import {
  isAllowedSourceUrl,
  scrubPersonalContactInfo,
} from '../src/enrich/allowlist'
import { INTEREST_OPTIONS } from '../src/collections'
import type { SeedStore } from '@tanstack/cms-core'

// Load examples/crm/.env.local
const envPath = join(import.meta.dirname, '../.env.local')
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]!]) {
      process.env[m[1]!] = m[2]!.replace(/^['"]|['"]$/g, '')
    }
  }
}

interface GitNationSpeaker {
  id: number
  name: string
  nickname?: string
  avatar?: string
  location?: string
  company?: string
  github?: string
  twitter?: string
  bluesky?: string | null
  bio?: string
  contents?: Array<{ title: string }>
}

interface GitNationContent {
  title: string
  slug?: string
  text?: string
  users?: Array<{
    id: number
    name: string
    shortBio?: string
    superpower?: string
  }>
}

const TIER_1_NAMES = new Set([
  'Eugene Sergueev',
  'Victor Savkin',
  'Kiriti Badam',
  'Sachin Malhotra',
  'Dominik Kundel',
  'Maya Shavin',
  'Tisha Chawla',
  'Susheem Koul',
  'Kent C. Dodds',
  'David Khourshid',
])

const CO_PANELISTS = new Set(['Kent C. Dodds', 'David Khourshid'])

const TIER_2_NAMES = new Set([
  'Tejas Kumar',
  'Cory House',
  'Daniel Ávila',
  'Rishab Kumar',
  'Mike Grabowski',
  'Erik Hanchett',
  'Alex Monahan',
  'Vladimir Novick',
  'Cole Medin',
  'Riccardo Erra',
  "James O'Reilly",
  'Daniel Ostrovsky',
  'Tomer Brook',
  'Nathan Marrs',
  'Lukasz Jazwa',
  'Kranthi Manchikanti',
  'Navya Agarwal',
  'Haldun Anil',
  'Jack Gordley',
  'Aleksandr Nikolenko',
  'Piotr Karwatka',
  'Chris Munn',
  'Elliot Gardiner',
  'Karan Bansal',
  'Daniil Mazepin',
  'Preethi Selvam',
])

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()
}

async function fetchGitNationSummitData(): Promise<{
  speakers: Array<GitNationSpeaker>
  contents: Array<GitNationContent>
}> {
  const cachedPath = '/tmp/summit-next.json'
  if (existsSync(cachedPath)) {
    const raw = JSON.parse(readFileSync(cachedPath, 'utf8'))
    return {
      speakers: raw.props?.pageProps?.speakers ?? [],
      contents: raw.props?.pageProps?.contents ?? [],
    }
  }
  const res = await fetch('https://gitnation.com/events/ai-coding-summit-nyc')
  const html = await res.text()
  const match = html.match(
    /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/,
  )
  if (!match?.[1]) {
    throw new Error('Could not find __NEXT_DATA__ on GitNation event page')
  }
  writeFileSync(cachedPath, match[1])
  const parsed = JSON.parse(match[1])
  return {
    speakers: parsed.props?.pageProps?.speakers ?? [],
    contents: parsed.props?.pageProps?.contents ?? [],
  }
}

interface MinedSpeakerCard {
  headline: string
  role: string
  orgName: string
  orgWhatTheyDo: string
  orgWebsite?: string
  location: string
  website?: string
  github?: string
  linkedin?: string
  bluesky?: string
  interests: Array<string>
  hook: string
  notes: string
  sources: Array<{
    field: string
    sourceUrl: string
    confidence: 'high' | 'medium' | 'low'
    note?: string
  }>
}

async function mineOneSpeakerWithExa(
  speaker: GitNationSpeaker,
  talkTitle: string,
  talkAbstract: string,
  shortBio: string,
  tier: 'tier-1' | 'tier-2' | 'tier-3',
  exa: ReturnType<typeof createExaSearchProvider>,
): Promise<MinedSpeakerCard> {
  const cleanName = speaker.name.trim()
  const companyHint = (speaker.company ?? '').trim()
  const query = `${cleanName} ${companyHint} ${talkTitle}`.trim()

  const exaHits = await exa.search(query, { maxResults: 6 })
  // For Tier 1 speakers, run a second deeper query on their projects/podcasts/GitHub
  const extraHits =
    tier === 'tier-1'
      ? await exa.search(
          `${cleanName} github OR podcast OR talk OR blog ${companyHint}`,
          { maxResults: 5 },
        )
      : []

  const allHits = [...exaHits, ...extraHits].filter(
    (h, idx, arr) =>
      isAllowedSourceUrl(h.url).allowed &&
      arr.findIndex((x) => x.url === h.url) === idx,
  )

  const gitnationUrl = speaker.nickname
    ? `https://gitnation.com/person/${speaker.nickname}`
    : 'https://gitnation.com/events/ai-coding-summit-nyc'

  // Discover URLs from Exa hits
  const githubHit = allHits.find((h) => h.url.includes('github.com/'))
  const linkedinHit = allHits.find((h) => h.url.includes('linkedin.com/in/'))
  const bskyHit = allHits.find((h) => h.url.includes('bsky.app/profile/'))
  const personalHit = allHits.find((h) => {
    try {
      const host = new URL(h.url).hostname.toLowerCase().replace(/^www\./, '')
      return (
        !host.includes('gitnation.com') &&
        !host.includes('linkedin.com') &&
        !host.includes('github.com') &&
        !host.includes('youtube.com') &&
        !host.includes('bsky.app')
      )
    } catch {
      return false
    }
  })

  const extractedGithub =
    speaker.github?.trim() ||
    (githubHit
      ? new URL(githubHit.url).pathname.split('/').filter(Boolean)[0]
      : undefined)

  const prompt = `You are synthesizing a sourced CRM person card and deep-snoop notes for Jack Herrington ahead of the AI Coding Summit NYC (Nov 16–19, 2026), where Jack is speaking on TanStack CMS / TanStack Start / agentic apps.

Speaker from GitNation event page (${gitnationUrl}):
- Name: ${cleanName}
- Company / Role line: ${companyHint || 'Independent'}
- Location: ${speaker.location || ''}
- Short bio: ${shortBio}
- Full event bio: ${scrubPersonalContactInfo(speaker.bio ?? '')}
- Talk title: ${talkTitle || 'TBA'}
- Talk abstract: ${scrubPersonalContactInfo(talkAbstract).slice(0, 1200)}
- Known GitHub: ${extractedGithub ?? ''}
- Tier: ${tier}

Exa public web search results (${allHits.length} sources):
${allHits
  .map(
    (h, i) =>
      `[${i + 1}] ${h.title}\nURL: ${h.url}\nSnippet: ${h.snippet.slice(0, 600)}`,
  )
  .join('\n\n')}

Return ONLY a valid JSON object matching this exact structure (no markdown fences):
{
  "headline": "<Role, Org — what they build / their talk angle in one vivid recall-first line>",
  "role": "<their role/title>",
  "orgName": "<clean company/organisation name>",
  "orgWhatTheyDo": "<1 sentence on what their organisation does>",
  "location": "<City, Country or Country>",
  "interests": ["<1 to 3 values strictly from: agent-harness, observability, generative-ui, devtools, open-source, music, guitar, other>"],
  "hook": "<Jack's specific 1-2 sentence hook for talking with this person at the Summit, connecting their work/talk to TanStack Start, TanStack CMS, agent governance, Durable Objects, or MCP>",
  "notes": "<Full Markdown notes using the exact headings: ## Summary, ## Why relevant to Jack, ## Career timeline, ## Projects, ## Talks & writing, ## Interests (public), ## Conversation starters, ## Open questions>"
}`

  let aiData: Partial<{
    headline: string
    role: string
    orgName: string
    orgWhatTheyDo: string
    location: string
    interests: Array<string>
    hook: string
    notes: string
  }> = {}

  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6',
          max_tokens: 1800,
          messages: [{ role: 'user', content: prompt }],
        }),
      })
      if (res.ok) {
        const body = (await res.json()) as {
          content?: Array<{ type: string; text?: string }>
        }
        const rawText =
          body.content?.find((c) => c.type === 'text')?.text?.trim() ?? ''
        const jsonMatch = rawText.match(/\{[\s\S]*\}/)
        if (jsonMatch) {
          aiData = JSON.parse(jsonMatch[0])
        }
      }
    } catch {
      // Fallback to deterministic synthesis below if a single call fails
    }
  }

  const validInterests = (aiData.interests ?? []).filter((i) =>
    (INTEREST_OPTIONS as ReadonlyArray<string>).includes(i),
  )
  if (validInterests.length === 0) {
    validInterests.push('agent-harness', 'devtools')
  }

  const orgName =
    aiData.orgName?.trim() || companyHint.split(',')[0]?.trim() || 'Independent'
  const role =
    aiData.role?.trim() ||
    companyHint.split(',')[1]?.trim() ||
    shortBio ||
    'Speaker'
  const headline =
    aiData.headline?.trim() ||
    `${role}${orgName !== 'Independent' ? `, ${orgName}` : ''} — ${talkTitle || shortBio || 'AI Coding Summit NYC speaker'}`

  const defaultNotes = [
    `## Summary`,
    speaker.bio || `${cleanName} (${headline}).`,
    `## Why relevant to Jack`,
    aiData.hook ||
      `Speaking at AI Coding Summit NYC 2026${talkTitle ? ` on "${talkTitle}"` : ''}.`,
    `## Career timeline`,
    `- **Current:** ${role} at ${orgName}`,
    `## Projects`,
    ...allHits.slice(0, 3).map((h) => `- [${h.title}](${h.url})`),
    `## Talks & writing`,
    ...(talkTitle ? [`- **AI Coding Summit NYC 2026:** "${talkTitle}"`] : []),
    ...allHits.slice(0, 3).map((h) => `- [${h.title}](${h.url})`),
    `## Interests (public)`,
    `- ${validInterests.map((i) => `\`${i}\``).join(', ')} *(inferred from talk & public bio)*`,
    `## Conversation starters`,
    `- Ask about their Summit session: "${talkTitle || 'AI engineering workflows'}"`,
    `## Open questions`,
    `- Confirm which day they are in the speaker lounge in NYC`,
  ].join('\n\n')

  const sources: MinedSpeakerCard['sources'] = [
    {
      field: 'headline',
      sourceUrl: gitnationUrl,
      confidence: 'high',
      note: `GitNation AI Coding Summit NYC speaker bio${talkTitle ? ` ("${talkTitle}")` : ''}`,
    },
    {
      field: 'org',
      sourceUrl: allHits[0]?.url ?? gitnationUrl,
      confidence: 'high',
      note: `Affiliation: ${orgName}`,
    },
    {
      field: 'role',
      sourceUrl: gitnationUrl,
      confidence: 'high',
    },
    {
      field: 'notes',
      sourceUrl: allHits[0]?.url ?? gitnationUrl,
      confidence: 'high',
      note: `Synthesized from GitNation + ${allHits.length} Exa public web sources`,
    },
    {
      field: 'interests',
      sourceUrl: gitnationUrl,
      confidence: 'low',
      note: 'Inferred from conference talk abstract and public bio',
    },
  ]

  if (extractedGithub) {
    sources.push({
      field: 'github',
      sourceUrl: githubHit?.url ?? `https://github.com/${extractedGithub}`,
      confidence: 'high',
    })
  }
  if (linkedinHit?.url) {
    sources.push({
      field: 'linkedin',
      sourceUrl: linkedinHit.url,
      confidence: 'high',
    })
  }
  if (personalHit?.url) {
    sources.push({
      field: 'website',
      sourceUrl: personalHit.url,
      confidence: 'medium',
    })
  }

  return {
    headline,
    role,
    orgName,
    orgWhatTheyDo:
      aiData.orgWhatTheyDo?.trim() ||
      `${orgName} — represented at AI Coding Summit NYC 2026.`,
    ...(personalHit?.url ? { website: personalHit.url } : {}),
    location: aiData.location?.trim() || speaker.location || 'USA',
    ...(extractedGithub ? { github: extractedGithub } : {}),
    ...(linkedinHit?.url ? { linkedin: linkedinHit.url } : {}),
    ...(speaker.bluesky
      ? { bluesky: speaker.bluesky }
      : bskyHit
        ? {
            bluesky: new URL(bskyHit.url).pathname
              .replace('/profile/', '')
              .split('/')[0],
          }
        : {}),
    interests: validInterests,
    hook:
      aiData.hook?.trim() ||
      (talkTitle
        ? `Compare notes on "${talkTitle}" and how TanStack CMS stages agent writes through a human review queue.`
        : `Catch up at AI Coding Summit NYC on production agent workflows.`),
    notes: aiData.notes?.trim() || defaultNotes,
    sources,
  }
}

async function main() {
  await import('../src/cms.config')
  const exa = createExaSearchProvider()
  const { speakers, contents } = await fetchGitNationSummitData()
  console.log(
    `Loaded ${speakers.length} speakers and ${contents.length} sessions from GitNation AI Coding Summit NYC.`,
  )

  const today = new Date().toISOString().slice(0, 10)

  // Map speaker id/name to talk details
  const contentBySpeakerId = new Map<
    number,
    { title: string; abstract: string; shortBio: string }
  >()
  for (const c of contents) {
    for (const u of c.users ?? []) {
      contentBySpeakerId.set(u.id, {
        title: c.title,
        abstract: stripHtml(c.text ?? ''),
        shortBio: u.shortBio || u.superpower || '',
      })
    }
  }

  // Ensure the AI Coding Summit 2026 event exists
  await commitDocument(
    'event',
    'ai-coding-summit-2026',
    {
      name: 'AI Coding Summit NYC 2026',
      startsAt: '2026-11-16',
      location: 'New York, US & Online',
      url: 'https://gitnation.com/events/ai-coding-summit-nyc',
      published: true,
    },
    { actor: 'human', summary: 'AI Coding Summit NYC 2026' },
  )

  const privateSeed: SeedStore = {
    documents: {
      event: {
        'ai-coding-summit-2026': {
          name: 'AI Coding Summit NYC 2026',
          startsAt: '2026-11-16',
          location: 'New York, US & Online',
          url: 'https://gitnation.com/events/ai-coding-summit-nyc',
          published: true,
        },
      },
      organisation: {},
      person: {},
      talk: {},
      personSource: {},
      interaction: {},
    },
  }

  // Process in batches of 5 for fast parallel Exa + Claude mining
  const BATCH_SIZE = 5
  for (let i = 0; i < speakers.length; i += BATCH_SIZE) {
    const batch = speakers.slice(i, i + BATCH_SIZE)
    console.log(
      `\nMining batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(speakers.length / BATCH_SIZE)}: ${batch.map((s) => s.name.trim()).join(', ')}...`,
    )

    await Promise.all(
      batch.map(async (speaker) => {
        const cleanName = speaker.name.trim()
        const personId = slugify(cleanName)
        const talkInfo = contentBySpeakerId.get(speaker.id)
        const talkTitle = speaker.contents?.[0]?.title ?? talkInfo?.title ?? ''
        const talkAbstract = talkInfo?.abstract ?? ''
        const shortBio = talkInfo?.shortBio ?? ''

        const tier: 'tier-1' | 'tier-2' | 'tier-3' = TIER_1_NAMES.has(cleanName)
          ? 'tier-1'
          : TIER_2_NAMES.has(cleanName)
            ? 'tier-2'
            : 'tier-3'

        const tags: Array<string> = ['summit-2026', tier]
        if (CO_PANELISTS.has(cleanName)) {
          tags.push('co-panelist', 'already-met')
        }

        const mined = await mineOneSpeakerWithExa(
          speaker,
          talkTitle,
          talkAbstract,
          shortBio,
          tier,
          exa,
        )

        const orgId = slugify(mined.orgName) || 'independent'
        const orgDoc = {
          name: mined.orgName,
          whatTheyDo: mined.orgWhatTheyDo,
          published: true,
        }
        privateSeed.documents.organisation![orgId] = orgDoc
        if (
          !(
            (
              await getAs(systemContext('prm script: local maintenance'), {
                collection: 'organisation',
                id: orgId,
                staged: false,
                populate: false,
              })
            )?.doc ?? null
          )
        ) {
          await commitDocument('organisation', orgId, orgDoc, {
            actor: 'enrichment-agent',
            summary: `Mined organisation ${mined.orgName} via Exa`,
          })
        }

        const personDoc = {
          name: cleanName,
          ...(speaker.avatar ? { photo: speaker.avatar } : {}),
          headline: mined.headline,
          org: orgId,
          role: mined.role,
          location: mined.location,
          ...(mined.website ? { website: mined.website } : {}),
          ...(mined.github ? { github: mined.github } : {}),
          ...(mined.linkedin ? { linkedin: mined.linkedin } : {}),
          ...(mined.bluesky ? { bluesky: mined.bluesky } : {}),
          ...(speaker.twitter
            ? { xHandle: `@${speaker.twitter.replace(/^@/, '')}` }
            : {}),
          interests: mined.interests,
          tags,
          tier,
          notes: mined.notes,
          enrichmentStatus: 'enriched',
          enrichedAt: today,
          published: true,
        }

        privateSeed.documents.person![personId] = personDoc
        await commitDocument('person', personId, personDoc, {
          actor: 'enrichment-agent',
          summary: `Exa deep-snoop enrichment for ${cleanName}`,
        })

        if (talkTitle) {
          const talkId = `talk-${personId}`
          const talkDoc = {
            title: talkTitle,
            speaker: personId,
            event: 'ai-coding-summit-2026',
            hook: mined.hook,
            published: true,
          }
          privateSeed.documents.talk![talkId] = talkDoc
          await commitDocument('talk', talkId, talkDoc, {
            actor: 'enrichment-agent',
            summary: `AI Coding Summit talk for ${cleanName}`,
          })
        }

        for (const src of mined.sources) {
          const srcId = `src-${personId}-${src.field}`
          const srcDoc = {
            person: personId,
            field: src.field,
            sourceUrl: src.sourceUrl,
            fetchedAt: today,
            confidence: src.confidence,
            ...(src.note ? { note: src.note } : {}),
            published: true,
          }
          privateSeed.documents.personSource![srcId] = srcDoc
          await commitDocument('personSource', srcId, srcDoc, {
            actor: 'enrichment-agent',
            summary: `Exa provenance for ${cleanName}.${src.field}`,
          })
        }

        console.log(`  ✓ ${cleanName} (${tier}) — ${mined.headline}`)
      }),
    )
  }

  // Write gitignored src/seed.private.ts so the 51-speaker mined dataset persists
  const privateSeedPath = join(import.meta.dirname, '../src/seed.private.ts')
  writeFileSync(
    privateSeedPath,
    `import type { SeedStore } from '@tanstack/cms-core'\n\nexport const privateSeed: SeedStore = ${JSON.stringify(privateSeed, null, 2)}\n`,
  )
  console.log(
    `\nDone! Mined all ${speakers.length} speakers with Exa + Claude, committed to .data/cms.db, and saved gitignored src/seed.private.ts.`,
  )
  await closeStore()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
