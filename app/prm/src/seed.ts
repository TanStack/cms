/**
 * Shipped seed dataset for `examples/crm` (§7 & §12 Decision 1).
 *
 * The repo ships a fictional-but-plausible Summit speaker roster (15 people
 * across 6 organisations, 1 event, talks, interactions, and `personSource`
 * provenance rows, including a same-name disambiguation case and a stale
 * contact).
 *
 * When a private, gitignored `src/seed.private.ts` file is present (exporting
 * `privateSeed: SeedStore`), `seed` merges/overrides with it so a personal
 * instance uses real contacts without ever committing them.
 */
import type { SeedStore } from '@tanstack/cms-core'

function avatarDataUrl(initials: string, bg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" rx="28" fill="${bg}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-family="ui-sans-serif, system-ui, sans-serif" font-size="54" font-weight="700">${initials}</text></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

export const publicSeed: SeedStore = {
  documents: {
    organisation: {
      'cloudflare-edge': {
        name: 'Cloudflare',
        whatTheyDo:
          'Edge network, Workers runtime, Durable Objects, and stateful AI agent infrastructure.',
        website: 'https://www.cloudflare.com',
        published: true,
      },
      'flo-health-ai': {
        name: 'Flo Health',
        whatTheyDo:
          'Consumer health platform running production AI platform & coding-agent memory infrastructure.',
        website: 'https://flo.health',
        published: true,
      },
      'nrwl-nx': {
        name: 'Nx (Nrwl)',
        whatTheyDo:
          'Monorepo build system, task orchestration, and workspace intelligence for large engineering orgs.',
        website: 'https://nx.dev',
        published: true,
      },
      'epic-web-kody': {
        name: 'EpicWeb / Kody',
        whatTheyDo:
          'Full-stack web workshops and Kody — a durable cloud platform of packages, secrets, and MCP servers for AI agents.',
        website: 'https://www.epicweb.dev',
        published: true,
      },
      'stately-ai': {
        name: 'Stately',
        whatTheyDo:
          'XState state machines, actor-model orchestration, and deterministic agent workflows.',
        website: 'https://stately.ai',
        published: true,
      },
      'veloce-compute': {
        name: 'Veloce Compute',
        whatTheyDo:
          'MicroVM sandboxes and sub-second snapshot restore for autonomous coding agents.',
        website: 'https://veloce.example.dev',
        published: true,
      },
    },

    event: {
      'ai-coding-summit-2026': {
        name: 'AI Coding Summit 2026',
        startsAt: '2026-11-16',
        location: 'New York / Jersey City, NY',
        url: 'https://aicodingsummit.example.com',
        published: true,
      },
    },

    group: {
      'ai-coding-summit-2026': {
        name: 'AI Coding Summit 2026',
        kind: 'event',
        description:
          'Annual conference on agent harnesses, durable state, and developer tools.',
        color: 'sea',
        startsAt: '2026-11-16T09:00:00Z',
        endsAt: '2026-11-17T18:00:00Z',
        location: 'New York / Jersey City, NY',
        url: 'https://aicodingsummit.example.com',
        published: true,
      },
      'timmys-birthday-2026': {
        name: "Timmy's Birthday Party",
        kind: 'event',
        description: 'Backyard pizza & board games for Timmy turning 8.',
        color: 'sun',
        startsAt: '2026-11-08T14:00:00Z',
        endsAt: '2026-11-08T17:30:00Z',
        location: 'Oak Street Park Pavilion',
        published: true,
      },
      tanstack: {
        name: 'TanStack',
        kind: 'group',
        description: 'Maintainers, contributors, and ecosystem builders.',
        color: 'sea',
        published: true,
      },
      creators: {
        name: 'Creators',
        kind: 'group',
        description: 'Educators, video creators, and workshop hosts.',
        color: 'plum',
        published: true,
      },
      founders: {
        name: 'Founders',
        kind: 'group',
        description: 'Devtools and AI infrastructure founders.',
        color: 'leaf',
        published: true,
      },
      neighbors: {
        name: 'Oak St & School Parents',
        kind: 'group',
        description: 'Local friends, neighbors, and kids school circle.',
        color: 'clay',
        published: true,
      },
    },

    eventRole: {
      'role-summit-eugene-sergueev': {
        person: 'eugene-sergueev',
        group: 'ai-coding-summit-2026',
        role: 'speaker',
        title: 'Episodic Memory & Evaluation Harnesses for 400+ Engineers',
        hook: 'Compare per-field provenance rows in TanStack CMS against vector-only agent memory.',
        priority: 'high',
        published: true,
      },
      'role-summit-kent-c-dodds': {
        person: 'kent-c-dodds',
        group: 'ai-coding-summit-2026',
        role: 'panel',
        title: 'Keynote Panel: Giving Your Agents a Durable Cloud (Kody + MCP)',
        hook: 'Live demo: Kody calling our PRM /api/mcp with the read-only key.',
        priority: 'high',
        published: true,
      },
      'role-summit-victor-savkin': {
        person: 'victor-savkin',
        group: 'ai-coding-summit-2026',
        role: 'speaker',
        title: 'Self-Healing CI & Monorepo Task Graphs for Autonomous Agents',
        hook: 'How TanStack CMS uses Nx task graphs to verify 20+ packages on every agent PR.',
        priority: 'high',
        published: true,
      },
      'role-summit-david-khourshid': {
        person: 'david-khourshid',
        group: 'ai-coding-summit-2026',
        role: 'panel',
        title: 'State Machines vs. Free-Form Agent Loops',
        hook: 'Show how our enrichment state machine (new -> enriching -> enriched / needs-disambiguation -> stale) prevents runaway loops.',
        priority: 'high',
        published: true,
      },
    },

    person: {
      'eugene-sergueev': {
        name: 'Eugene Sergueev',
        aliases: ['Evgeny Sergueev', 'esergueev'],
        aliasesText: 'Evgeny Sergueev · esergueev',
        pronouns: 'he/him',
        photo: avatarDataUrl('ES', '#2563eb'),
        headline:
          'Head of AI Platform, Flo Health — coding-agent memory & evaluation pipelines at scale',
        org: 'flo-health-ai',
        groups: ['ai-coding-summit-2026', 'founders'],
        role: 'Head of AI Platform',
        location: 'London, UK',
        website: 'https://esergueev.example.dev',
        github: 'esergueev',
        linkedin: 'https://www.linkedin.com/in/eugene-sergueev',
        bluesky: 'esergueev.bsky.social',
        interests: ['agent-harness', 'observability'],
        tags: ['summit-2026', 'tier-1', 'follow-up'],
        tier: 'tier-1',
        notes: `## Summary
Leads the internal AI platform at Flo Health, focused on long-horizon coding-agent memory, episodic recall, and production evaluation harnesses across 400+ engineers.

## Why relevant to Jack
His Summit talk on structured episodic memory for coding agents directly overlaps with how TanStack CMS stages and audits agent-proposed knowledge.

## Conversation starters
- How Flo gates agent memory writes vs. letting agents self-poison context
- Comparing per-field provenance rows against vector-only memory stores`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-28',
        lastContactAt: '2026-10-18',
        published: true,
      },

      'kent-c-dodds': {
        name: 'Kent C. Dodds',
        aliases: ['KCD', 'kentcdodds'],
        aliasesText: 'KCD · kentcdodds',
        pronouns: 'he/him',
        photo: avatarDataUrl('KD', '#4f46e5'),
        headline:
          'Creator of EpicWeb & Kody — agents cloud (packages, secrets, MCP registry) and React educator',
        org: 'epic-web-kody',
        groups: ['ai-coding-summit-2026', 'creators', 'tanstack'],
        role: 'Founder',
        location: 'Utah, USA',
        birthday: '11-05',
        website: 'https://kentcdodds.com',
        github: 'kentcdodds',
        linkedin: 'https://www.linkedin.com/in/kentcdodds',
        bluesky: 'kentcdodds.com',
        xHandle: '@kentcdodds',
        interests: ['agent-harness', 'devtools', 'open-source'],
        tags: ['summit-2026', 'tier-1', 'co-panelist', 'already-met'],
        tier: 'tier-1',
        notes: `## Summary
Founder of EpicWeb and creator of Kody, an agents' cloud providing versioned packages, secret injection at the network boundary, and connected MCP servers. Keynotes right before Jack's talk.

## Why relevant to Jack
Co-panelist and longtime friend. Registering this PRM's \`/api/mcp\` server in Kody is the live ecosystem demo for November.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-28',
        lastContactAt: '2026-10-27',
        published: true,
      },

      'david-khourshid': {
        name: 'David Khourshid',
        photo: avatarDataUrl('DK', '#7c3aed'),
        headline:
          'Founder of Stately & creator of XState — state machines, actor model for deterministic agents, pianist',
        org: 'stately-ai',
        role: 'Founder',
        location: 'Orlando, FL',
        website: 'https://stately.ai',
        github: 'davidkpiano',
        linkedin: 'https://www.linkedin.com/in/davidkpiano',
        bluesky: 'davidkpiano.bsky.social',
        interests: ['agent-harness', 'generative-ui', 'open-source', 'music'],
        tags: ['summit-2026', 'tier-1', 'co-panelist', 'already-met'],
        tier: 'tier-1',
        notes: `## Summary
Creator of XState and founder of Stately. Speaks on bounding LLM agent loops with explicit state machines and actor supervision.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-25',
        lastContactAt: '2026-10-20',
        published: true,
      },

      'victor-savkin': {
        name: 'Victor Savkin',
        photo: avatarDataUrl('VS', '#059669'),
        headline:
          'Co-founder & CTO, Nx — monorepo task graph intelligence and autonomous repo-scale refactoring agents',
        org: 'nrwl-nx',
        role: 'Co-founder & CTO',
        location: 'Toronto, Canada',
        website: 'https://nx.dev',
        github: 'vsavkin',
        linkedin: 'https://www.linkedin.com/in/victorsavkin',
        interests: ['devtools', 'agent-harness', 'open-source'],
        tags: ['summit-2026', 'tier-1'],
        tier: 'tier-1',
        notes: `## Summary
Co-founder of Nx (Nrwl). Building CI self-healing and workspace-graph-aware coding agents that use Nx project graph metadata to scope edits.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-26',
        published: true,
      },

      'kiriti-badam': {
        name: 'Kiriti Badam',
        photo: avatarDataUrl('KB', '#0d9488'),
        headline:
          'Staff AI Runtime Engineer, Veloce Compute — sub-second microVM sandboxes & copy-on-write forks for coding agents',
        org: 'veloce-compute',
        role: 'Staff AI Runtime Engineer',
        location: 'San Francisco, CA',
        website: 'https://veloce.example.dev/team/kiriti',
        github: 'kbadam-vm',
        interests: ['agent-harness', 'observability', 'devtools'],
        tags: ['summit-2026', 'tier-1'],
        tier: 'tier-1',
        notes: `## Summary
Works on speculative microVM branching so coding agents can test 5 candidate patches in parallel sandboxes and discard 4 in under 200ms.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-24',
        published: true,
      },

      'maya-shavin': {
        name: 'Maya Shavin',
        photo: avatarDataUrl('MS', '#db2777'),
        headline:
          'Senior Staff Frontend Architect, Cloudflare — generative UI streaming & accessible design systems',
        org: 'cloudflare-edge',
        role: 'Senior Staff Frontend Architect',
        location: 'Tel Aviv',
        website: 'https://mayashavin.com',
        github: 'mayashavin',
        interests: ['generative-ui', 'open-source', 'devtools'],
        tags: ['summit-2026', 'tier-1', 'already-met'],
        tier: 'tier-1',
        notes: `## Summary
Works on streaming server-driven UI components and accessible agent canvases.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-22',
        lastContactAt: '2026-09-14',
        published: true,
      },

      'sachin-malhotra': {
        name: 'Sachin Malhotra',
        photo: avatarDataUrl('SM', '#ea580c'),
        headline:
          'Principal Observability Architect, Veloce Compute — OpenTelemetry traces & cost attribution for multi-agent runs',
        org: 'veloce-compute',
        role: 'Principal Observability Architect',
        location: 'Seattle, WA',
        github: 'smalhotra-otel',
        interests: ['observability', 'agent-harness'],
        tags: ['summit-2026', 'tier-2'],
        tier: 'tier-2',
        notes: `## Summary
Maintains open-source span conventions for tool-calling agents and per-run token/search cost caps.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-20',
        published: true,
      },

      'dominik-kundel': {
        name: 'Dominik Kundel',
        photo: avatarDataUrl('DK', '#0284c7'),
        headline:
          'Head of Developer Experience, Flo Health — DX metrics, CLI ergonomics, and MCP server tooling',
        org: 'flo-health-ai',
        role: 'Head of Developer Experience',
        location: 'Berlin, Germany',
        github: 'dkundel',
        interests: ['devtools', 'open-source'],
        tags: ['summit-2026', 'tier-2'],
        tier: 'tier-2',
        notes: `## Summary
Focused on zero-config MCP onboarding for internal engineering teams.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-19',
        published: true,
      },

      'tisha-chawla': {
        name: 'Tisha Chawla',
        photo: avatarDataUrl('TC', '#9333ea'),
        headline:
          'Lead Product Engineer, Stately — visual workflow diffs & human-in-the-loop review queues',
        org: 'stately-ai',
        role: 'Lead Product Engineer',
        location: 'New York, NY',
        github: 'tchawla-stately',
        interests: ['generative-ui', 'agent-harness'],
        tags: ['summit-2026', 'tier-2', 'follow-up'],
        tier: 'tier-2',
        notes: `## Summary
Co-presenting on human review UX for multi-step agent proposals.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-10-18',
        published: true,
      },

      'susheem-koul': {
        name: 'Susheem Koul',
        photo: avatarDataUrl('SK', '#65a30d'),
        headline:
          'Distributed Systems Engineer, Nx — remote build cache protocol & content-addressed artifacts',
        org: 'nrwl-nx',
        role: 'Distributed Systems Engineer',
        location: 'London, UK',
        github: 'skoul-nx',
        interests: ['devtools', 'observability'],
        tags: ['summit-2026', 'tier-2'],
        tier: 'tier-2',
        notes: `## Summary
Works on content-addressed caching and provenance hashes for build and agent outputs.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-06-10',
        published: true,
      },

      'claire-moreau': {
        name: 'Claire Moreau',
        photo: avatarDataUrl('CM', '#0891b2'),
        headline:
          'Staff Security Engineer, Veloce Compute — capability-scoped credentials & outbound network allowlists for agents',
        org: 'veloce-compute',
        role: 'Staff Security Engineer',
        location: 'Paris, France',
        github: 'cmoreau-sec',
        interests: ['agent-harness', 'observability'],
        tags: ['summit-2026', 'tier-3'],
        tier: 'tier-3',
        notes: `## Summary
Designs network-boundary secret injection and domain allowlists for untrusted agent execution.`,
        enrichmentStatus: 'stale',
        enrichedAt: '2026-05-15',
        published: true,
      },

      'marco-bellini': {
        name: 'Marco Bellini',
        photo: avatarDataUrl('MB', '#be123c'),
        headline:
          'Creator of RiffLab — WebAudio guitar amp DSP in WebAssembly & local-first audio worklets',
        org: 'epic-web-kody',
        role: 'Independent Speaker',
        location: 'Milan, Italy',
        github: 'mbellini-dsp',
        interests: ['music', 'guitar', 'open-source'],
        tags: ['summit-2026', 'tier-3'],
        tier: 'tier-3',
        notes: `## Summary
Builds browser-based tube amp modellers and latency-free jam rooms.`,
        enrichmentStatus: 'enriched',
        enrichedAt: '2026-06-01',
        published: true,
      },

      'alex-chen': {
        name: 'Alex Chen',
        photo: avatarDataUrl('AC', '#64748b'),
        headline:
          'Needs disambiguation — two speakers named Alex Chen (Veloce Compute vs. Stately)',
        location: 'San Francisco, CA',
        tags: ['summit-2026'],
        tier: 'unranked',
        notes: `## Disambiguation required (§5.2)
Two plausible public profiles match **Alex Chen** ("Summit speaker"):

1. **Alex Chen** — Runtime Systems Engineer at Veloce Compute (works on Firecracker snapshot restore). Source: \`https://veloce.example.dev/speakers/alex-chen\`
2. **Alex Chen** — Design Systems Engineer at Stately (works on visual statechart editors). Source: \`https://stately.ai/team/alex-chen\`

Pick one candidate in \`/agent\` or edit this note with the chosen org/handle and click **Enrich**.`,
        enrichmentStatus: 'needs-disambiguation',
        enrichedAt: '2026-10-28',
        published: true,
      },
    },

    talk: {
      'talk-eugene-sergueev': {
        title: 'Episodic Memory for Coding Agents Across 400 Engineers',
        speaker: 'eugene-sergueev',
        event: 'ai-coding-summit-2026',
        hook: 'Show how TanStack CMS review queue prevents agent memory self-poisoning; compare with Flo Health pipelines.',
        published: true,
      },
      'talk-kent-c-dodds': {
        title: 'Keynote: Your Agents Need a Cloud (Kody + MCP in Practice)',
        speaker: 'kent-c-dodds',
        event: 'ai-coding-summit-2026',
        hook: 'Live demo: the PRM MCP server registered in Kody via mcpServerAdd and queried from a second agent.',
        published: true,
      },
      'talk-david-khourshid': {
        title: 'Taming Wild Agent Loops with State Machines',
        speaker: 'david-khourshid',
        event: 'ai-coding-summit-2026',
        hook: 'Co-panelist — riff on deterministic state transitions vs open-ended tool loops.',
        published: true,
      },
      'talk-victor-savkin': {
        title: 'Repo-Scale Autonomous Refactoring with Project Graphs',
        speaker: 'victor-savkin',
        event: 'ai-coding-summit-2026',
        hook: 'We use Nx in tanstack-cms — compare graph-scoped agent context with monorepo task boundaries.',
        published: true,
      },
      'talk-kiriti-badam': {
        title: 'Sub-200ms Speculative MicroVM Forks for Agent Eval',
        speaker: 'kiriti-badam',
        event: 'ai-coding-summit-2026',
        hook: 'Ask about running best-of-N coding agents against isolated SQLite snapshots.',
        published: true,
      },
      'talk-maya-shavin': {
        title: 'Streaming Generative UI Without Losing Accessibility',
        speaker: 'maya-shavin',
        event: 'ai-coding-summit-2026',
        hook: 'Catch up since last conference; compare streaming UI blocks with CMS block schemas.',
        published: true,
      },
      'talk-sachin-malhotra': {
        title: 'OpenTelemetry Conventions for Multi-Agent Spend & Traces',
        speaker: 'sachin-malhotra',
        event: 'ai-coding-summit-2026',
        hook: 'Per-run search & LLM budget caps ($0.10 quick / $1.00 deep snoop).',
        published: true,
      },
      'talk-dominik-kundel': {
        title: 'Zero-Friction MCP Servers for Internal Platform Teams',
        speaker: 'dominik-kundel',
        event: 'ai-coding-summit-2026',
        hook: 'Compare role-scoped MCP keys (read-only vs author) and credential-bound agent attribution.',
        published: true,
      },
      'talk-tisha-chawla': {
        title: 'Designing Review Queues Humans Actually Enjoy Using',
        speaker: 'tisha-chawla',
        event: 'ai-coding-summit-2026',
        hook: 'Walk through our per-person coalesced diff and provenance badges in /review.',
        published: true,
      },
    },

    interaction: {
      'int-eugene-1': {
        person: 'eugene-sergueev',
        date: '2026-10-18',
        kind: 'call',
        summary:
          'Pre-summit speaker sync on agent memory governance and provenance schemas.',
        followUp: 'Send him the PRM repo link once live.',
        event: 'ai-coding-summit-2026',
        published: true,
      },
      'int-kent-1': {
        person: 'kent-c-dodds',
        date: '2026-10-27',
        kind: 'talked',
        summary:
          'Coordinated keynote-to-talk handoff and verified Kody mcpServerAdd with the PRM endpoint.',
        followUp: 'Run the live Kody->PRM query check on hotel Wi-Fi Monday.',
        event: 'ai-coding-summit-2026',
        published: true,
      },
      'int-david-1': {
        person: 'david-khourshid',
        date: '2026-10-20',
        kind: 'panel',
        summary:
          'Panel prep call with Kent and David for the Tuesday afternoon slot.',
        event: 'ai-coding-summit-2026',
        published: true,
      },
      'int-maya-1': {
        person: 'maya-shavin',
        date: '2026-09-14',
        kind: 'met',
        summary:
          'Met at React Alicante speaker dinner; talked about accessible CMS blocks.',
        published: true,
      },
    },

    personSource: {
      'src-eugene-headline': {
        person: 'eugene-sergueev',
        field: 'headline',
        sourceUrl:
          'https://aicodingsummit.example.com/speakers/eugene-sergueev',
        fetchedAt: '2026-10-28',
        confidence: 'high',
        note: 'GitNation event speaker page bio.',
        published: true,
      },
      'src-eugene-org': {
        person: 'eugene-sergueev',
        field: 'org',
        sourceUrl:
          'https://aicodingsummit.example.com/speakers/eugene-sergueev',
        fetchedAt: '2026-10-28',
        confidence: 'high',
        published: true,
      },
      'src-eugene-interests': {
        person: 'eugene-sergueev',
        field: 'interests',
        sourceUrl:
          'https://aicodingsummit.example.com/speakers/eugene-sergueev',
        fetchedAt: '2026-10-28',
        confidence: 'low',
        note: 'Inferred from talk abstract on coding-agent memory and evaluation.',
        published: true,
      },
      'src-kent-headline': {
        person: 'kent-c-dodds',
        field: 'headline',
        sourceUrl: 'https://kentcdodds.com/about',
        fetchedAt: '2026-10-28',
        confidence: 'high',
        published: true,
      },
      'src-victor-headline': {
        person: 'victor-savkin',
        field: 'headline',
        sourceUrl: 'https://nx.dev/company',
        fetchedAt: '2026-10-26',
        confidence: 'high',
        published: true,
      },
      'src-kiriti-headline': {
        person: 'kiriti-badam',
        field: 'headline',
        sourceUrl: 'https://veloce.example.dev/team/kiriti',
        fetchedAt: '2026-10-24',
        confidence: 'high',
        published: true,
      },
    },
  },
}

// Optional private, gitignored seed (`src/seed.private.ts`).
const privateModules =
  typeof import.meta.glob === 'function'
    ? import.meta.glob<{ privateSeed?: SeedStore; default?: SeedStore }>(
        './seed.private.ts',
        { eager: true },
      )
    : {}

function resolveSeed(): SeedStore {
  const privMod = Object.values(privateModules)[0]
  const priv = privMod?.privateSeed ?? privMod?.default
  if (!priv) return publicSeed
  const merged: SeedStore = { documents: {} }
  const allCols = new Set([
    ...Object.keys(publicSeed.documents),
    ...Object.keys(priv.documents),
  ])
  for (const col of allCols) {
    merged.documents[col] = {
      ...(publicSeed.documents[col] ?? {}),
      ...(priv.documents[col] ?? {}),
    }
  }
  return merged
}

export const seed: SeedStore = resolveSeed()
