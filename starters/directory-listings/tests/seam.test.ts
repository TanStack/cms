import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  approve,
  closeStore,
  listPending,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { registerDirectoryListingsCms } from '../src/cms.config'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-directory-listings — Class #13 (Seam S3, S4, S6) acceptance suite', () => {
  it('stages untrusted submissions and claims through S3 moderation, fails closed for submitters on admin (S4), and serves faceted + city search', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-directory-'))
    dirs.push(dataDir)
    registerDirectoryListingsCms({ dataDir })
    const handler = createCmsApiHandler()

    // S4: Submitter actor fails closed against the canned admin API
    const submitterAdminAttempt = await handler(
      new Request('http://localhost/api/cms/v1/ops/approveChange', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-actor': 'submitter:stranger@example.com',
        },
        body: JSON.stringify({ id: 'any' }),
      }),
    )
    expect(submitterAdminAttempt.status).toBe(401)

    // S3: Stranger submits a listing; it stages into Governance and is not visible in search before approval
    const sub = (await invokeAnyOp(
      'submitPublicListing',
      {
        listingId: 'roaster-olympia',
        submitterEmail: 'stranger@example.com',
        businessName: 'Cascadia Espresso Roasters',
        category: 'roaster',
        city: 'Portland',
        description: 'Single-origin micro-lots.',
      },
      { request: new Request('http://localhost') },
    )) as { staged: boolean; pendingId: string }
    expect(sub.staged).toBe(true)

    const beforeApprovalSearch = (await invokeAnyOp(
      'searchDirectoryListings',
      { city: 'Portland' },
      { request: new Request('http://localhost') },
    )) as { total: number }
    expect(beforeApprovalSearch.total).toBe(0)

    // Moderator approves submission
    await approve(sub.pendingId)

    // Faceted + city homepage search now finds the listing
    const afterApprovalSearch = (await invokeAnyOp(
      'searchDirectoryListings',
      { category: 'roaster', city: 'Portland' },
      { request: new Request('http://localhost') },
    )) as { total: number; items: Array<{ id: string }> }
    expect(afterApprovalSearch.total).toBe(1)
    expect(afterApprovalSearch.items[0]?.id).toBe('roaster-olympia')

    // Business owner submits a claim; claim is staged in S3 until moderator approves
    const claim = (await invokeAnyOp(
      'claimListing',
      {
        listingId: 'roaster-olympia',
        claimantEmail: 'owner@cascadia-espresso.example.com',
      },
      { request: new Request('http://localhost') },
    )) as { staged: boolean; pendingId: string }
    expect(claim.staged).toBe(true)
    expect(await listPending()).toHaveLength(1)

    await approve(claim.pendingId)
    const updated =
      (
        await getAs(systemContext('test'), {
          collection: 'listing',
          id: 'roaster-olympia',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(updated?.claimedByEmail).toBe('owner@cascadia-espresso.example.com')
  })
})
