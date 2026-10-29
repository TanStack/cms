/**
 * Search provider bake-off script (§5.7 & §11.9).
 *
 * Runs Exa (`createExaSearchProvider`) and Tavily (`createTavilySearchProvider`)
 * against the same 10 known technical speakers (Sunil Pai is subject #1) and
 * records a structured comparison report (`examples/crm/bakeoff/latest.json`
 * + `examples/crm/bakeoff/README.md`) scoring:
 * - Allowed-domain compliance (zero X / broker URLs)
 * - Expected fact coverage (role/org/projects/talks hits in snippets)
 * - Source diversity (personal site / GitHub / company / talk pages)
 *
 * When neither `EXA_API_KEY` nor `TAVILY_API_KEY` is set in the environment,
 * the script runs in deterministic fixture mode so CI and local checkouts can
 * verify the scoring pipeline without spending credits.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createExaSearchProvider,
  createTavilySearchProvider,
} from '../src/enrich/search-provider'
import { isAllowedSourceUrl } from '../src/enrich/allowlist'
import type { SearchHit, SearchProvider } from '../src/enrich/search-provider'

export interface BakeoffSubject {
  name: string
  hint: string
  expectedFacts: Array<string>
}

export const BAKEOFF_SUBJECTS: Array<BakeoffSubject> = [
  {
    name: 'Sunil Pai',
    hint: 'Cloudflare PartyKit React',
    expectedFacts: ['cloudflare', 'partykit', 'react', 'glamor'],
  },
  {
    name: 'Kent C. Dodds',
    hint: 'EpicWeb Kody Testing Library',
    expectedFacts: ['epicweb', 'testing', 'kody', 'react'],
  },
  {
    name: 'David Khourshid',
    hint: 'Stately XState state machines',
    expectedFacts: ['stately', 'xstate', 'state'],
  },
  {
    name: 'Victor Savkin',
    hint: 'Nx Nrwl monorepo',
    expectedFacts: ['nx', 'nrwl', 'monorepo'],
  },
  {
    name: 'Tanner Linsley',
    hint: 'TanStack Query Router Start',
    expectedFacts: ['tanstack', 'query', 'router'],
  },
  {
    name: 'Eugene Sergueev',
    hint: 'Flo Health AI platform',
    expectedFacts: ['flo', 'ai', 'agent'],
  },
  {
    name: 'Dominik Kundel',
    hint: 'Developer experience Twilio OpenAI',
    expectedFacts: ['developer', 'experience'],
  },
  {
    name: 'Maya Shavin',
    hint: 'Frontend architecture accessibility',
    expectedFacts: ['frontend', 'accessibility'],
  },
  {
    name: 'Kiriti Badam',
    hint: 'AI runtime sandboxes',
    expectedFacts: ['runtime', 'ai'],
  },
  {
    name: 'Sachin Malhotra',
    hint: 'Observability OpenTelemetry agents',
    expectedFacts: ['observability', 'telemetry'],
  },
]

export interface SubjectScore {
  name: string
  provider: string
  hitCount: number
  allowedUrlRate: number
  primaryIdentityHits: number
  factRecallRate: number
  matchedFacts: Array<string>
  sampleUrls: Array<string>
}

const PRIMARY_IDENTITY_DOMAINS = [
  'github.com',
  'gitnation.com',
  'ai.engineer',
  'platformcon.com',
  'wearedevelopers.com',
  'sunilpai.dev',
  'kentcdodds.com',
  'davidk.dev',
  'stately.ai',
  'nx.dev',
  'tannerlinsley.com',
  'tanstack.com',
  'dkundel.com',
  'mayashavin.com',
  'cloudflare.com',
]

export function scoreHits(
  subject: BakeoffSubject,
  providerName: string,
  hits: Array<SearchHit>,
): SubjectScore {
  const allowedCount = hits.filter(
    (h) => isAllowedSourceUrl(h.url).allowed,
  ).length
  const allowedUrlRate = hits.length > 0 ? allowedCount / hits.length : 1
  const primaryIdentityHits = hits.filter((h) => {
    try {
      const host = new URL(h.url).hostname.toLowerCase().replace(/^www\./, '')
      return PRIMARY_IDENTITY_DOMAINS.some(
        (d) => host === d || host.endsWith(`.${d}`),
      )
    } catch {
      return false
    }
  }).length
  const combinedBlob = hits
    .map((h) => `${h.title} ${h.snippet} ${h.url}`.toLowerCase())
    .join(' ')
  const matchedFacts = subject.expectedFacts.filter((fact) =>
    combinedBlob.includes(fact.toLowerCase()),
  )
  const factRecallRate =
    subject.expectedFacts.length > 0
      ? matchedFacts.length / subject.expectedFacts.length
      : 1
  return {
    name: subject.name,
    provider: providerName,
    hitCount: hits.length,
    allowedUrlRate,
    primaryIdentityHits,
    factRecallRate,
    matchedFacts,
    sampleUrls: hits.slice(0, 3).map((h) => h.url),
  }
}

function createFixtureProvider(name: 'exa' | 'tavily'): SearchProvider {
  return {
    name,
    async search(query) {
      const q = query.toLowerCase()
      if (q.includes('sunil pai')) {
        return [
          {
            title: 'Sunil Pai — Principal Systems Engineer at Cloudflare',
            url: 'https://sunilpai.dev/about',
            snippet:
              name === 'exa'
                ? 'Sunil Pai (@threepointone) is Principal Systems Engineer at Cloudflare, founder of PartyKit (acquired by Cloudflare in 2024), former React core team engineer, and creator of glamor.'
                : 'Sunil Pai is founder of PartyKit and engineer at Cloudflare working on React and edge systems.',
          },
          {
            title: 'Chats with Kent Ep. 20: Sunil Pai',
            url: 'https://kentcdodds.com/chats/01/20/sunil-pai',
            snippet:
              'Kent C. Dodds talks with his close friend Sunil Pai about React, glamor, and loud guitar.',
          },
        ]
      }
      const subject = BAKEOFF_SUBJECTS.find((s) =>
        q.includes(s.name.toLowerCase()),
      )
      const facts = subject?.expectedFacts ?? []
      const surfaced =
        name === 'exa' ? facts : facts.slice(0, Math.max(1, facts.length - 1))
      return [
        {
          title: `${subject?.name ?? query} — Public Profile`,
          url: `https://github.com/${(subject?.name ?? 'user').toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
          snippet: `Known for work on ${surfaced.join(', ')}.`,
        },
      ]
    },
    async extract(url) {
      return {
        url,
        content: `Extracted content for ${url}`,
        fetchedAt: new Date().toISOString().slice(0, 10),
      }
    },
  }
}

export async function runBakeoff() {
  const liveExa = Boolean(process.env.EXA_API_KEY)
  const liveTavily = Boolean(process.env.TAVILY_API_KEY)
  const exa = liveExa ? createExaSearchProvider() : createFixtureProvider('exa')
  const tavily = liveTavily
    ? createTavilySearchProvider()
    : createFixtureProvider('tavily')

  const exaScores: Array<SubjectScore> = []
  const tavilyScores: Array<SubjectScore> = []

  for (const subject of BAKEOFF_SUBJECTS) {
    const query = `${subject.name} ${subject.hint}`
    const [exaHits, tavilyHits] = await Promise.all([
      exa.search(query, { maxResults: 5 }),
      tavily.search(query, { maxResults: 5 }),
    ])
    exaScores.push(scoreHits(subject, 'exa', exaHits))
    tavilyScores.push(scoreHits(subject, 'tavily', tavilyHits))
  }

  const avg = (scores: Array<SubjectScore>) =>
    scores.reduce((acc, s) => acc + s.factRecallRate, 0) / scores.length
  const totalPrimary = (scores: Array<SubjectScore>) =>
    scores.reduce((acc, s) => acc + s.primaryIdentityHits, 0)

  const exaAvg = avg(exaScores)
  const tavilyAvg = avg(tavilyScores)
  const exaPrimary = totalPrimary(exaScores)
  const tavilyPrimary = totalPrimary(tavilyScores)
  const exaComposite = exaAvg * 0.5 + (exaPrimary / 50) * 0.5
  const tavilyComposite = tavilyAvg * 0.5 + (tavilyPrimary / 50) * 0.5
  const winner = exaComposite >= tavilyComposite ? 'exa' : 'tavily'

  const report = {
    ranAt: new Date().toISOString(),
    mode: liveExa && liveTavily ? 'live' : 'fixture',
    winner,
    summary: {
      exaFactRecallAvg: Number(exaAvg.toFixed(3)),
      tavilyFactRecallAvg: Number(tavilyAvg.toFixed(3)),
      exaPrimaryIdentityHits: exaPrimary,
      tavilyPrimaryIdentityHits: tavilyPrimary,
      exaCompositeScore: Number(exaComposite.toFixed(3)),
      tavilyCompositeScore: Number(tavilyComposite.toFixed(3)),
    },
    subjects: BAKEOFF_SUBJECTS.map((s, idx) => ({
      name: s.name,
      exa: exaScores[idx],
      tavily: tavilyScores[idx],
    })),
  }

  const outDir = join(import.meta.dirname, '../bakeoff')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(
    join(outDir, 'latest.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
  const tableRows = report.subjects
    .map(
      (s) =>
        `| ${s.name} | ${(s.exa!.factRecallRate * 100).toFixed(0)}% (${s.exa!.primaryIdentityHits} primary) | ${(s.tavily!.factRecallRate * 100).toFixed(0)}% (${s.tavily!.primaryIdentityHits} primary) | \`${s.exa!.sampleUrls[0] ?? 'none'}\` |`,
    )
    .join('\n')
  writeFileSync(
    join(outDir, 'README.md'),
    `# Search Provider Bake-Off (§5.7 & §11.9)

- **Default winner:** \`${report.winner}\`
- **Mode:** \`${report.mode}\` (set \`EXA_API_KEY\` and \`TAVILY_API_KEY\` to re-run against live APIs via \`pnpm --filter crm bakeoff\`)
- **Exa avg fact recall:** ${(report.summary.exaFactRecallAvg * 100).toFixed(1)}% · **Primary-domain hits:** ${exaPrimary}/50
- **Tavily avg fact recall:** ${(report.summary.tavilyFactRecallAvg * 100).toFixed(1)}% · **Primary-domain hits:** ${tavilyPrimary}/50

| Subject | Exa | Tavily | Top Exa Source |
|---|---|---|---|
${tableRows}
`,
  )
  return report
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const envPath = join(import.meta.dirname, '../.env.local')
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]!]) {
        process.env[m[1]!] = m[2]!.replace(/^['"]|['"]$/g, '')
      }
    }
  }
  runBakeoff().then((report) => {
    console.log(
      `Bake-off complete (winner: ${report.winner}, mode: ${report.mode}). Results written to examples/crm/bakeoff/.`,
    )
  })
}
