import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { collections } from '@tanstack/cms-core'
import {
  approve,
  closeStore,
  commitDocument,
  listPending,
  systemContext,
  queryDocumentSummariesAs,
  getAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { cmsMcp } from '@tanstack/cms-api/mcp'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import {
  REVIEW_ONLY_ROUTES_CONFIG,
  SEED_PEOPLE,
  registerContactCardsCms,
} from '../src/cms.config'
import { definition } from '../src/cms.definition'
import {
  ContactCardsReviewScreen,
  PersonCardView,
  RelationshipTimelineView,
} from '../src/views'

const __dirname = dirname(fileURLToPath(import.meta.url))
const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-contact-cards — Class #10 (Seam S1, S3, S5, S6) acceptance suite', () => {
  it('uses only public @tanstack/cms-ui-react/primitives in its bespoke card, timeline, and review views (Seam S1 & S6)', () => {
    const viewSource = readFileSync(
      resolve(__dirname, '../src/views.tsx'),
      'utf8',
    )
    expect(viewSource).toContain("from '@tanstack/cms-ui-react/primitives'")
    expect(viewSource).not.toContain('@tanstack/cms-ui-react/site')
    expect(viewSource).not.toContain('components/editor/')
    expect(PersonCardView).toBeTypeOf('function')
    expect(RelationshipTimelineView).toBeTypeOf('function')
    expect(ContactCardsReviewScreen).toBeTypeOf('function')
    const mounted = createRoutes(definition, REVIEW_ONLY_ROUTES_CONFIG).children
    expect(mounted?.map((r) => (r.type === 'route' ? r.path : r.type))).toEqual(
      [
        '/review',
        '/api/cms',
        '/api/cms/v1/$',
        '/api/mcp',
        '/api/media',
        '/api/media/$name',
      ],
    )
  })

  it('proves faceted what-people-do search, read-only /ask citations, and per-agent staged writes (Seam S3 & S5)', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-contact-cards-'))
    dirs.push(dataDir)
    registerContactCardsCms({ dataDir })
    const handler = createCmsApiHandler({ mcp: cmsMcp })

    for (const seed of SEED_PEOPLE) {
      await commitDocument('person', seed.id, seed.doc)
    }

    // Faceted search by what-people-do + specialty facet
    const analytical = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'person',
      search: 'Analytical',
      columns: ['name', 'whatTheyDo', 'specialty'],
    })
    expect(analytical.total).toBe(1)
    expect(analytical.items[0]?.id).toBe('ada-lovelace')

    const compilers = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'person',
      search: 'compilers',
      columns: ['name', 'whatTheyDo', 'specialty'],
    })
    expect(compilers.total).toBe(2)

    // Read-only `/ask` contract returns cited answers and "Not in the data." when absent
    const askHit = (await invokeAnyOp(
      'askContacts',
      { question: 'Apollo', specialty: 'systems' },
      {
        request: new Request('http://localhost/api/cms/v1/ops/askContacts', {
          headers: { 'x-actor': 'ask-reader' },
        }),
      },
    )) as { answer: string; citations: Array<string> }
    expect(askHit.answer).toContain('Margaret Hamilton')
    expect(askHit.citations).toEqual(['person:margaret-hamilton'])

    const askMiss = (await invokeAnyOp(
      'askContacts',
      { question: 'QuantumBiology' },
      {
        request: new Request('http://localhost/api/cms/v1/ops/askContacts', {
          headers: { 'x-actor': 'ask-reader' },
        }),
      },
    )) as { answer: string; citations: Array<string> }
    expect(askMiss.answer).toBe('Not in the data.')
    expect(askMiss.citations).toEqual([])

    // Per-agent actor stages a new relationship write via HTTP/MCP contract; never auto-applied
    const agentRes = await handler(
      new Request('http://localhost/api/cms/v1/ops/save_document', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-actor': 'agent:card-assistant',
        },
        body: JSON.stringify({
          collection: 'relationship',
          id: 'rel-1',
          doc: {
            summary: 'Discussed compiler passes with Ada',
            person: 'ada-lovelace',
            occurredAt: '2026-10-15',
          },
          create: true,
        }),
      }),
    )
    expect(agentRes.status).toBe(200)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'relationship',
          id: 'rel-1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()

    const pending = await listPending()
    expect(pending).toHaveLength(1)
    expect(pending[0]?.docId).toBe('rel-1')

    await approve(pending[0]!.id)
    const committedRel =
      (
        await getAs(systemContext('test'), {
          collection: 'relationship',
          id: 'rel-1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(committedRel?.summary).toBe('Discussed compiler passes with Ada')

    // Confirm no PRM product-only collections exist in contact-cards
    expect(collections().enrichmentJob).toBeUndefined()
    expect(collections().event).toBeUndefined()
  })
})
