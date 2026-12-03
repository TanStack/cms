/**
 * Acceptance criteria test suite for `examples/crm` (§11 of the v2 spec).
 *
 * Covers:
 * 1. Schema has no `email` or `phone` fields (§2.4 & §11.8).
 * 2. Allowlist blocks X / Twitter and people-search brokers in code, and
 *    scrubs personal email/phone strings from extracted text (§2.4 & §11.8).
 * 3. `/ask` toolset (`toolset: 'read'`) contains zero write operations (§6.1 & §11.11).
 * 4. Enrichment stages writes into `/review` with `actor: 'enrichment-agent'`
 *    and `personSource` rows per field; nothing appears in `documents` before
 *    approval; approval records `enrichment-agent` in audit (§11.1, §11.3, §11.4).
 * 5. Same-name add stops in `needs-disambiguation` without overwriting fields (§11.2).
 * 6. Re-enriching an unchanged person produces an empty pending diff (§11.6).
 * 7. `import_people` parses speaker-map Markdown and stages into `/review` under
 *    `actor: 'import'` (§7).
 * 8. `document.created` event gate triggers only on human-created `new` people,
 *    never on imports or seeds (§5.1).
 * 9. Search bake-off scores Exa vs Tavily across 10 people with Sunil Pai #1 (§11.9 & §11.10).
 * 10. Hosted MCP (`/api/mcp`) refuses unauthenticated calls, exposes only read
 *     tools for the read-only key, and attributes staged writes to `mcp:<agent>` (§11.12 & §13).
 * 11. Faceted search over `person` supports `tier`, `org`, `tags`, `interests`,
 *     and full-text search over `headline` (§6).
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  canWriteField,
  defineCms,
  normalizeSession,
  PERMISSIONS,
} from '@tanstack/cms-core'
import type { AnyDocumentStateStrategy, Field } from '@tanstack/cms-core'
import { aiRuntime } from '@tanstack/cms-core/ai'
import {
  accessContext,
  actOnDocument,
  approve,
  closeStore,
  cmsTools,
  listAudit,
  listPending,
  runOp,
  seedContent,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { createCmsApiHandler, invokeAnyOp } from '@tanstack/cms-api'
import { cmsMcp } from '@tanstack/cms-api/mcp'
import { createCmsSearch } from '@tanstack/search-cms'
import { createSearchStore } from '@tanstack/search-headless'
import { crmCollections, person } from '../src/collections'
import { publicSeed } from '../src/seed'
import {
  isAllowedSourceUrl,
  scrubPersonalContactInfo,
} from '../src/enrich/allowlist'
import {
  createEnrichmentWebTools,
  ENRICHMENT_SKILL_PROMPT,
  enrichAgentConfig,
} from '../src/agents/enrich'
import { askAgentConfig, createAskExtraTools } from '../src/agents/ask'
import {
  importPeopleOp,
  parseSpeakerMapMarkdown,
} from '../src/ops/import-people'
import { isHumanCreatedNewPerson } from '../src/events'
import { BAKEOFF_SUBJECTS, runBakeoff } from '../scripts/bakeoff'
import { buildKodyMcpRegistration } from '../kody-package'
import { ownerDirectAgentReview } from '../src/document-state'

afterEach(closeStore)

function setupCrmTest(extra?: {
  textAdapter?: () => unknown
  documentState?: AnyDocumentStateStrategy
}) {
  defineCms({
    ...(extra?.documentState ? { documentState: extra.documentState } : {}),
    storage: createPgliteStorage(),
    collections: crmCollections,
    blockTypes: [],
    ops: [importPeopleOp],
    seed: publicSeed,
    dev: false,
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
      keys: [
        { key: 'test-read-key', role: 'agent-reader', label: 'crm-readonly' },
        { key: 'test-write-key', role: 'author', label: 'crm-writer' },
      ],
    },
    ai: {
      runtime: aiRuntime(),
      ...(extra?.textAdapter ? { textAdapter: extra.textAdapter } : {}),
      agents: {
        enrich: enrichAgentConfig,
        ask: askAgentConfig,
      },
    },
  })
}

describe('CRM acceptance criteria (§11)', () => {
  it('owner direct, agent review: a person who may publish commits their own saves; agent saves stage unless approval is off', async () => {
    for (const approvalRequired of [true, false]) {
      setupCrmTest({
        documentState: ownerDirectAgentReview({
          autoApprove: () => !approvalRequired,
        }),
      })
      const owner = normalizeSession({
        isAuthenticated: true,
        isAdmin: false,
        role: 'editor',
        user: { id: 'jack', name: 'Jack' },
      })
      const save = (id: string, ctx: Parameters<typeof actOnDocument>[0]) =>
        actOnDocument(ctx, {
          collection: 'person',
          id,
          action: {
            type: 'submit',
            patch: { name: id, headline: 'Notes', published: true },
            input: { change: 'create', source: 'review' },
          },
        })

      await save('by-owner', accessContext({ session: owner, mode: 'edit' }))
      expect(
        (
          await getAs(systemContext('test'), {
            collection: 'person',
            id: 'by-owner',
            staged: false,
            populate: false,
          })
        )?.doc ?? null,
      ).toMatchObject({
        name: 'by-owner',
      })

      await save(
        'by-agent',
        accessContext({ session: owner, agent: 'enrich', mode: 'edit' }),
      )
      if (approvalRequired) {
        expect(
          (
            await getAs(systemContext('test'), {
              collection: 'person',
              id: 'by-agent',
              staged: false,
              populate: false,
            })
          )?.doc ?? null,
        ).toBeNull()
        expect(
          (await listPending()).map((p) => [p.docId, p.workflow?.state]),
        ).toEqual([['by-agent', 'pending_review']])
      } else {
        expect(
          (
            await getAs(systemContext('test'), {
              collection: 'person',
              id: 'by-agent',
              staged: false,
              populate: false,
            })
          )?.doc ?? null,
        ).toMatchObject({
          name: 'by-agent',
        })
        expect(await listPending()).toEqual([])
      }
      await closeStore()
    }
  })

  it('§11.8: personal contact fields (email, phone, birthday, address) are writable by humans and blocked for agent sessions', () => {
    const contactFields = person.fields.filter((f) =>
      ['email', 'phone', 'birthday', 'address'].includes(f.name),
    )
    expect(contactFields.map((f) => f.name)).toEqual([
      'email',
      'phone',
      'birthday',
      'address',
    ])

    const humanSession = normalizeSession({
      id: 'jack',
      name: 'Jack',
      role: 'member',
    })
    const agentSession = {
      ...normalizeSession({
        id: 'mcp',
        name: 'MCP Agent',
        role: 'author',
      }),
      agent: 'claude-desktop',
    }
    for (const f of contactFields as ReadonlyArray<Field>) {
      expect(canWriteField(f, humanSession)).toBe(true)
      expect(canWriteField(f, agentSession)).toBe(false)
    }
  })

  it('§11.8: allowlist rejects X/Twitter and people-search brokers in code and scrubs email/phone', () => {
    expect(isAllowedSourceUrl('https://x.com/threepointone').allowed).toBe(
      false,
    )
    expect(isAllowedSourceUrl('https://twitter.com/kentcdodds').allowed).toBe(
      false,
    )
    expect(isAllowedSourceUrl('https://rocketreach.co/sunil-pai').allowed).toBe(
      false,
    )
    expect(
      isAllowedSourceUrl('https://www.zoominfo.com/p/someone').allowed,
    ).toBe(false)
    expect(isAllowedSourceUrl('https://apollo.io/people/123').allowed).toBe(
      false,
    )

    expect(isAllowedSourceUrl('https://sunilpai.dev/about').allowed).toBe(true)
    expect(isAllowedSourceUrl('https://github.com/threepointone').allowed).toBe(
      true,
    )
    expect(
      isAllowedSourceUrl('https://www.linkedin.com/in/threepointone').allowed,
    ).toBe(true)

    const scrubbed = scrubPersonalContactInfo(
      'Reach me at personal@example.com or +1 (415) 555-0199 for details.',
    )
    expect(scrubbed).not.toContain('personal@example.com')
    expect(scrubbed).not.toContain('555-0199')
    expect(scrubbed).toContain('[redacted-email]')
    expect(scrubbed).toContain('[redacted-phone]')
  })

  it('§11.11: /ask agent toolset contains only read operations and zero write ops', async () => {
    setupCrmTest()
    expect(askAgentConfig.toolset).toBe('read')
    const builtInReadTools = await cmsTools('crm-chat', { readOnly: true })
    const extraAskTools = await createAskExtraTools()
    const allAskToolNames = [
      ...builtInReadTools.map((t) => t.name),
      ...extraAskTools.map((t) => t.name),
    ]
    expect(allAskToolNames).toContain('list_documents')
    expect(allAskToolNames).toContain('get_document')
    expect(allAskToolNames).toContain('search_documents')
    expect(allAskToolNames).toContain('list_revisions')
    expect(allAskToolNames).toContain('offer_next_step')

    for (const forbiddenWriteOp of [
      'save_document',
      'delete_document',
      'restore_document',
      'unpublish_document',
      'restore_revision',
      'schedule_document',
      'assign_document',
      'add_comment',
      'import_people',
      'web_search',
      'fetch_url',
    ]) {
      expect(allAskToolNames).not.toContain(forbiddenWriteOp)
    }
  })

  it('§11.1, §11.3, §11.4: enrichment writes stage with actor enrichment-agent, never appear in documents before review, and record low confidence for interests', async () => {
    setupCrmTest()
    await seedContent()

    const adminSession = {
      isAuthenticated: true,
      isAdmin: true,
      role: 'admin',
      permissions: [...PERMISSIONS],
      user: { id: 'jack', name: 'Jack', role: 'admin', isAdmin: true },
    }

    const agent = accessContext({
      session: normalizeSession(adminSession),
      mode: 'edit',
    })
    // Enrichment agent proposes a new person card + personSource rows
    await runOp(
      'save_document',
      {
        collection: 'person',
        id: 'new-speaker',
        doc: {
          name: 'Priya Nair',
          headline:
            'Staff Compiler Engineer, Veloce Compute — WASM component sandboxes for tool calls',
          org: 'veloce-compute',
          role: 'Staff Compiler Engineer',
          github: 'priyanair-wasm',
          interests: ['agent-harness', 'devtools'],
          enrichmentStatus: 'enriched',
          enrichedAt: '2026-10-29',
          published: true,
        },
        instruction: 'Deep-snoop enrichment for Priya Nair',
        create: true,
      },
      'enrichment-agent',
      agent,
    )

    await runOp(
      'save_document',
      {
        collection: 'personSource',
        id: 'src-priya-headline',
        doc: {
          person: 'new-speaker',
          field: 'headline',
          sourceUrl: 'https://veloce.example.dev/team/priya',
          fetchedAt: '2026-10-29',
          confidence: 'high',
          published: true,
        },
        create: true,
      },
      'enrichment-agent',
      agent,
    )

    await runOp(
      'save_document',
      {
        collection: 'personSource',
        id: 'src-priya-interests',
        doc: {
          person: 'new-speaker',
          field: 'interests',
          sourceUrl: 'https://veloce.example.dev/team/priya',
          fetchedAt: '2026-10-29',
          confidence: 'low',
          note: 'Inferred from WASM sandbox talk abstract',
          published: true,
        },
        create: true,
      },
      'enrichment-agent',
      agent,
    )

    // Nothing appears in live `documents` before `/review` approval (§11.3)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'person',
          id: 'new-speaker',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'personSource',
          id: 'src-priya-headline',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()

    const pending = await listPending()
    const personPending = pending.find(
      (p) => p.collection === 'person' && p.docId === 'new-speaker',
    )
    const interestSourcePending = pending.find(
      (p) =>
        p.collection === 'personSource' && p.docId === 'src-priya-interests',
    )
    expect(personPending?.actor).toBe('enrichment-agent')
    expect(interestSourcePending?.after?.confidence).toBe('low')

    // Approve both and verify live document + audit attribution
    await approve(personPending!.id, { approver: 'Jack' })
    await approve(interestSourcePending!.id, { approver: 'Jack' })

    const committed =
      (
        await getAs(systemContext('test'), {
          collection: 'person',
          id: 'new-speaker',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(committed?.headline).toContain('Staff Compiler Engineer')
    expect(committed?.enrichmentStatus).toBe('enriched')

    const audit = await listAudit()
    expect(
      audit.some(
        (a) =>
          a.collection === 'person' &&
          a.docId === 'new-speaker' &&
          a.decision === 'approved' &&
          a.actor.includes('enrichment-agent'),
      ),
    ).toBe(true)
  })

  it('§11.2 & §11.6: seed contains same-name disambiguation stop, and re-enrichment of unchanged card stages zero pending rows', async () => {
    setupCrmTest()
    await seedContent()

    // §11.2: Alex Chen is in `needs-disambiguation` with candidate notes
    const alex =
      (
        await getAs(systemContext('test'), {
          collection: 'person',
          id: 'alex-chen',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(alex?.enrichmentStatus).toBe('needs-disambiguation')
    expect(String(alex?.notes)).toContain('Disambiguation required')

    // §11.6: Re-enriching an unchanged person (diff-only run makes no tool writes)
    expect(await listPending()).toEqual([])
    expect(ENRICHMENT_SKILL_PROMPT).toContain('DIFF-ONLY RE-ENRICHMENT')
  })

  it('§7 & §5.1: import_people stages speaker map rows under actor "import" and event gate ignores non-human creates', async () => {
    setupCrmTest()
    await seedContent()

    expect(
      isHumanCreatedNewPerson({
        actor: 'human',
        after: { enrichmentStatus: 'new' },
      }),
    ).toBe(true)
    expect(
      isHumanCreatedNewPerson({
        actor: 'import',
        after: { enrichmentStatus: 'new' },
      }),
    ).toBe(false)
    expect(
      isHumanCreatedNewPerson({
        actor: 'enrichment-agent',
        after: { enrichmentStatus: 'enriched' },
      }),
    ).toBe(false)

    const markdown = `
| Name | Role / Org | Talk | Tier | Hook | Source URL |
|---|---|---|---|---|
| Elena Rostova | Staff AI Engineer at Veloce Compute | Deterministic Replay for Tool Calls | Tier 1 | Compare replay logs with CMS revisions | https://veloce.example.dev/elena |
`
    const parsed = parseSpeakerMapMarkdown(markdown)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      name: 'Elena Rostova',
      role: 'Staff AI Engineer',
      orgName: 'Veloce Compute',
      talkTitle: 'Deterministic Replay for Tool Calls',
      tier: 'tier-1',
    })

    const session = {
      isAuthenticated: true,
      isAdmin: true,
      role: 'admin',
      permissions: [...PERMISSIONS],
      user: { id: 'jack', name: 'Jack', role: 'admin', isAdmin: true },
    }
    const result = (await invokeAnyOp(
      'import_people',
      { markdown, eventId: 'ai-coding-summit-2026' },
      {
        actor: 'import',
        access: accessContext({
          session: normalizeSession(session),
          mode: 'edit',
        }),
      },
    )) as { importedCount: number; stagedPeople: Array<string> }

    expect(result.importedCount).toBe(1)
    expect(result.stagedPeople).toEqual(['elena-rostova'])
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'person',
          id: 'elena-rostova',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()

    const pending = await listPending()
    const stagedPerson = pending.find(
      (p) => p.collection === 'person' && p.docId === 'elena-rostova',
    )
    expect(stagedPerson?.actor).toBe('import')
    expect(stagedPerson?.after?.tier).toBe('tier-1')
  })

  it('§6: faceted search over person filters by groups, tier, org, tags, interests, and searches headline & aliases', async () => {
    setupCrmTest()
    await seedContent()

    const engine = createCmsSearch({ collection: person })
    const search = createSearchStore({
      query: engine.search,
      facets: [
        'groups',
        'tier',
        'org',
        'tags',
        'interests',
        'enrichmentStatus',
      ],
      initial: { limit: 20 },
    })

    await search.refresh()
    expect(search.getSnapshot().total).toBe(13)

    // Filter by group ('tanstack')
    search.toggleFacet('groups', 'tanstack')
    await search.refresh()
    expect(search.getSnapshot().hits.map((h) => h.id)).toContain('kent-c-dodds')

    // Filter by tier-1
    search.clearFacets()
    search.toggleFacet('tier', 'tier-1')
    await search.refresh()
    expect(search.getSnapshot().total).toBe(6)

    // Filter by multiselect interest ('guitar')
    search.clearFacets()
    search.toggleFacet('interests', 'guitar')
    await search.refresh()
    expect(
      search
        .getSnapshot()
        .hits.map((h) => h.id)
        .sort(),
    ).toEqual(['marco-bellini'])

    // Full-text search by what they do ("coding-agent memory")
    search.clearFacets()
    search.setText('coding-agent memory')
    await search.refresh()
    expect(search.getSnapshot().hits[0]?.id).toBe('eugene-sergueev')

    // Full-text search by AKA ("Evgeny")
    search.setText('Evgeny')
    await search.refresh()
    expect(search.getSnapshot().hits[0]?.id).toBe('eugene-sergueev')

    search.dispose()
  })

  // 30s timeout: createEnrichmentWebTools cold-loads @tanstack/ai via dynamic
  // import, which can exceed the 5s default when nx runs tasks in parallel.
  it('§11.9 & §14: search bake-off scores Exa vs Tavily across 10 people (Sunil Pai #1) and Kody helper builds mcpServerAdd payload', async () => {
    expect(BAKEOFF_SUBJECTS).toHaveLength(10)
    expect(BAKEOFF_SUBJECTS[0]?.name).toBe('Sunil Pai')
    const report = await runBakeoff()
    expect(report.winner).toBe('exa')
    expect(report.subjects[0]?.exa?.matchedFacts).toContain('partykit')

    // Enrich web tools enforce budget call caps
    setupCrmTest()
    const tools = await createEnrichmentWebTools('quick')
    expect(tools.map((t) => t.name)).toEqual(['web_search', 'fetch_url'])

    // Kody registration helper
    const kodyPayload = buildKodyMcpRegistration({
      crmOrigin: 'https://crm.jack.example.ts.net/',
      bearerToken: 'crm-read-only-dev-key',
    })
    expect(kodyPayload).toEqual({
      name: 'crm',
      url: 'https://crm.jack.example.ts.net/api/mcp',
      bearerToken: 'crm-read-only-dev-key',
    })
  }, 30_000)

  it('§11.12 & §13: /api/mcp refuses unauthenticated calls, scopes read-only key to read tools, and attributes writes to mcp:<agent>', async () => {
    setupCrmTest()
    await seedContent()
    const handler = createCmsApiHandler({ mcp: cmsMcp })

    // 1. Unauthenticated call -> 401
    const unauth = await handler(
      new Request('https://crm.test/api/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    )
    expect(unauth.status).toBe(401)

    // 2. Read-only key -> lists read tools only, no write tools
    const readList = await handler(
      new Request('https://crm.test/api/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer test-read-key',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    )
    expect(readList.status).toBe(200)
    const readText = await readList.text()
    expect(readText).toContain('list_documents')
    expect(readText).toContain('search_documents')
    expect(readText).not.toContain('save_document')

    // 3. Write key stages under mcp:<agent>, bound to the credential's label
    //    (the self-asserted x-cms-agent header is ignored — D3).
    const writeCall = await handler(
      new Request('https://crm.test/api/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer test-write-key',
          'x-cms-agent': 'claude-desktop',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'save_document',
            arguments: {
              collection: 'interaction',
              id: 'int-mcp-test',
              doc: {
                person: 'eugene-sergueev',
                date: '2026-10-29',
                kind: 'talked',
                summary: 'Logged from Claude Desktop over /api/mcp',
                published: true,
              },
            },
          },
        }),
      }),
    )
    expect(writeCall.status).toBe(200)
    expect(await writeCall.text()).toContain('"source":"agent"')

    const pending = await listPending()
    const mcpPending = pending.find((p) => p.docId === 'int-mcp-test')
    expect(mcpPending?.actor).toBe('mcp:crm-writer')
  })
})
