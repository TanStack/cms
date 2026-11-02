import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  approve,
  closeStore,
  commitDocument,
  listPending,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import {
  registerEditorialPublicationCms,
  sentIssuesOutbox,
} from '../src/cms.config'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-editorial-publication — Class #6 (Seam S1, S3, S4, S6) acceptance suite', () => {
  it('enforces draft -> review -> schedule workflow, member != staff isolation (S4), paywall gating, and email issue delivery', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-editorial-'))
    dirs.push(dataDir)
    registerEditorialPublicationCms({ dataDir })
    const handler = createCmsApiHandler()

    // Seed free and paid subscribers
    await commitDocument('memberSubscription', 'sub-free', {
      email: 'reader-free@example.com',
      tier: 'free',
      published: true,
    })
    await commitDocument('memberSubscription', 'sub-paid', {
      email: 'reader-paid@example.com',
      tier: 'paid',
      published: true,
    })

    // S4: Paid member token fails closed against the canned admin API
    const memberAdminAttempt = await handler(
      new Request('http://localhost/api/cms/v1/ops/listDocumentSummaries', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-actor': 'member:paid',
        },
        body: JSON.stringify({ collection: 'issue', status: 'all' }),
      }),
    )
    expect(memberAdminAttempt.status).toBe(401)

    // S3: Author proposes a paid issue (draft -> review -> schedule)
    await invokeAnyOp(
      'create_document',
      {
        collection: 'issue',
        id: 'issue-42',
        doc: {
          title: 'Deep Dive: Distributed SQLite',
          authorName: 'Alex Chen',
          accessTier: 'paid',
          scheduledAt: '2026-11-15T09:00:00Z',
          body: 'Full subscriber-only technical investigation.',
          emailSent: false,
          published: true,
        },
      },
      {
        request: new Request(
          'http://localhost/api/cms/v1/ops/create_document',
          {
            headers: { 'x-actor': 'staff:author' },
          },
        ),
        actor: 'staff:author',
      },
    )

    const pending = await listPending()
    expect(pending).toHaveLength(1)
    await approve(pending[0]!.id)

    // Paywall check: free member gets `paywalled: true` and `body: null`
    const freeRead = (await invokeAnyOp(
      'readPublicationIssue',
      { issueId: 'issue-42', memberEmail: 'reader-free@example.com' },
      { request: new Request('http://localhost') },
    )) as { paywalled: boolean; body: string | null }
    expect(freeRead.paywalled).toBe(true)
    expect(freeRead.body).toBeNull()

    // Paid member unlocks full body
    const paidRead = (await invokeAnyOp(
      'readPublicationIssue',
      { issueId: 'issue-42', memberEmail: 'reader-paid@example.com' },
      { request: new Request('http://localhost') },
    )) as { paywalled: boolean; body: string | null }
    expect(paidRead.paywalled).toBe(false)
    expect(paidRead.body).toContain('Full subscriber-only')

    // Managing editor sends the email newsletter issue to paid subscribers
    const sent = (await invokeAnyOp(
      'sendNewsletterIssue',
      { issueId: 'issue-42' },
      {
        request: new Request('http://localhost', {
          headers: { 'x-actor': 'staff:editor' },
        }),
      },
    )) as { sent: boolean; recipients: Array<string> }
    expect(sent.sent).toBe(true)
    expect(sent.recipients).toEqual(['reader-paid@example.com'])
    expect(sentIssuesOutbox).toHaveLength(1)
  })
})
