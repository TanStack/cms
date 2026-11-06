/**
 * Characterization of the human save paths over HTTP: `save` (and
 * `bulkDocuments`) picks stage, draft or commit from the caller's
 * `content.publish` permission and the live document's published flag. `save`
 * answers with `writeResultOutput`; `write` below reads its `state` back as the
 * table's `{ ok, staged, draft?, pendingId?, doc }`. The review decisions
 * (`approveChange`, `rejectChange`) record the session user as the approver.
 * Over HTTP the writer is recorded as `api`, the transport's actor.
 *
 * Each test is one row of the behaviour table. Phase 4a of the core API
 * refactor must keep every row green with its `review` and `direct` document
 * state strategies. Rows marked `characterization: current behaviour` look
 * surprising and are pinned as-is on purpose. The engine-level table lives in
 * `packages/core/tests/characterization/workflow-suite.ts`.
 *
 * Rows labelled `known bug, fixed in phase 4 (#N: …)`, with the test name
 * suffixed `[known bug, fixed in phase 4 (#N)]`, pin behaviour that was ruled
 * a bug on 2026-11-05 (cms-refactor-plan.md § Phase 4). They stay green until
 * phase 4 fixes the bug and updates the row in the same diff; rows marked
 * `fixed in phase 4a (#N)` or `fixed in phase 4b (#N)` pin the fix. N
 * matches the decision list (#1–#10) in workflow-suite.ts; this table covers
 * #4 (one pending change mixes sources, fixed in phase 4b), #5 (a direct
 * commit leaves a stale proposal behind, fixed in phase 4b) and #6
 * (autoApprove saves report `staged: true`, fixed in phase 4a).
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  commitDocument,
  listAudit,
  listPending,
  getAs,
  publicContext,
  systemContext,
  listRevisionsAs,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../../src/http'
import { writeResultOutput } from '../../src/outputs'
import { cleanup, req, setupCms } from '../helpers'
import type { CmsConfig } from '@tanstack/cms-core'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(name: string, input: unknown, role: string) {
  const res = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  // oxlint-disable-next-line typescript/no-explicit-any -- assertions probe op-specific result shapes
  const body = (await res.json()) as {
    result?: any
    error?: { code: string; details?: unknown }
  }
  return {
    status: res.status,
    result: body.result,
    code: body.error?.code,
    details: body.error?.details,
  }
}

/**
 * A `save`, checked against the published `writeResultOutput` schema, read
 * back as the table's result: an open draft is `{ staged: false, draft: true,
 * pendingId }`, an open review change set is `{ staged: true, pendingId }`,
 * and no open change set is `{ staged: false }`.
 */
async function write(name: 'save', input: unknown, role: string) {
  const res = await call(name, input, role)
  expect(res.status).toBe(200)
  expect(writeResultOutput.safeParse(res.result).success).toBe(true)
  const result = res.result as {
    doc: Record<string, unknown>
    state: { changeSet: { id: string; source: string } | null }
  }
  const changeSet = result.state.changeSet
  const out: {
    ok: true
    staged: boolean
    draft?: boolean
    pendingId?: string
    doc: Record<string, unknown>
  } = { ok: true, staged: changeSet?.source === 'review', doc: result.doc }
  if (changeSet?.source === 'draft') out.draft = true
  if (changeSet) out.pendingId = changeSet.id
  return out
}

async function seed(extra: Partial<CmsConfig> = {}) {
  setupCms(extra)
  await commitDocument('post', 'live', { title: 'Live', published: true })
  await commitDocument('post', 'wip', { title: 'WIP', published: false })
}

const liveTitle = async (id: string) =>
  (await getAs(publicContext(), { collection: 'post', id, populate: false }))
    ?.doc.title

const committed = async (id: string) =>
  (
    await getAs(systemContext('test'), {
      collection: 'post',
      id,
      staged: false,
      populate: false,
    })
  )?.doc ?? null

describe('save: publisher (editor holds content.publish)', () => {
  it('save({ create: true }) commits: { ok, staged: false, doc } with no pendingId; revision "Created document"', async () => {
    await seed()
    const out = await write(
      'save',
      { collection: 'post', id: 'new', doc: { title: 'New' }, create: true },
      'editor',
    )
    expect(Object.keys(out).sort()).toEqual(['doc', 'ok', 'staged'])
    expect(out).toMatchObject({ ok: true, staged: false })
    expect(out.doc).toMatchObject({ title: 'New', _revision: 1 })
    expect(
      (await listRevisionsAs(systemContext('test'), 'post', 'new'))[0],
    ).toMatchObject({
      actor: 'api',
      summary: 'Created document',
    })
    expect(await listPending()).toEqual([])
  })

  it('save on an unpublished doc commits directly', async () => {
    await seed()
    const out = await write(
      'save',
      { collection: 'post', id: 'wip', doc: { title: 'WIP 2' } },
      'editor',
    )
    expect(Object.keys(out).sort()).toEqual(['doc', 'ok', 'staged'])
    expect(out.doc).toMatchObject({ title: 'WIP 2', _revision: 2 })
  })

  it('save on a published doc saves a draft: { staged: false, draft: true, pendingId }; live unchanged', async () => {
    await seed()
    const out = await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Live v2' } },
      'editor',
    )
    expect(out).toMatchObject({
      staged: false,
      draft: true,
      pendingId: expect.any(String),
      doc: { title: 'Live v2' },
    })
    expect(await listPending()).toEqual([
      expect.objectContaining({
        id: out.pendingId,
        source: 'draft',
        actor: 'api',
        baseRevision: 1,
      }),
    ])
    expect(await liveTitle('live')).toBe('Live')
  })

  it('a second draft save builds on the draft, not the live doc, and coalesces', async () => {
    await seed()
    const first = await write(
      'save',
      {
        collection: 'post',
        id: 'live',
        doc: { title: 'Draft', cover: '/a.png' },
      },
      'editor',
    )
    const second = await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Draft 2' } },
      'editor',
    )
    expect(second.pendingId).toBe(first.pendingId)
    expect(second.doc).toMatchObject({ title: 'Draft 2', cover: '/a.png' })
    expect((await listPending())[0]?.version).toBe(2)
  })

  it('save({ publish: true }) on a published doc commits and folds the draft in', async () => {
    await seed()
    await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Draft' } },
      'editor',
    )
    const out = await write(
      'save',
      {
        collection: 'post',
        id: 'live',
        doc: { title: 'Final' },
        publish: true,
      },
      'editor',
    )
    expect(Object.keys(out).sort()).toEqual(['doc', 'ok', 'staged'])
    expect(await listPending()).toEqual([])
    expect(await liveTitle('live')).toBe('Final')
    expect((await committed('live'))?._revision).toBe(2)
  })

  it('save with published: false on a published doc commits the unpublish immediately', async () => {
    await seed()
    const out = await write(
      'save',
      {
        collection: 'post',
        id: 'live',
        doc: { title: 'Live', published: false },
      },
      'editor',
    )
    expect(out.draft).toBeUndefined()
    expect(await liveTitle('live')).toBeUndefined()
  })

  it('a collection access.publish rule that excludes the editor makes the same save stage', async () => {
    setupCms({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
          access: { publish: ['admin'] },
        },
      ],
    })
    const out = await write(
      'save',
      { collection: 'post', id: 'new', doc: { title: 'New' }, create: true },
      'editor',
    )
    expect(out).toMatchObject({ staged: true, pendingId: expect.any(String) })
    expect(await committed('new')).toBeNull()
  })

  it('bulkDocuments publish commits the latest draft; unpublish keeps the live content', async () => {
    await seed()
    await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Drafted' } },
      'editor',
    )
    await write(
      'save',
      {
        collection: 'post',
        id: 'wip',
        doc: { title: 'WIP' },
      },
      'editor',
    )
    const published = await call(
      'bulkDocuments',
      { collection: 'post', ids: ['live', 'wip'], action: 'publish' },
      'editor',
    )
    expect(published.result.ok).toBe(true)
    expect(await liveTitle('live')).toBe('Drafted')
    expect(await liveTitle('wip')).toBe('WIP')
    expect(await listPending()).toEqual([])
    expect(
      (await listRevisionsAs(systemContext('test'), 'post', 'wip'))[0]?.summary,
    ).toBe('Bulk publish')
    await call(
      'bulkDocuments',
      { collection: 'post', ids: ['live'], action: 'unpublish' },
      'editor',
    )
    expect(await committed('live')).toMatchObject({
      title: 'Drafted',
      published: false,
    })
  })

  it('bulkDocuments is publisher-only: an author is FORBIDDEN', async () => {
    await seed()
    const res = await call(
      'bulkDocuments',
      { collection: 'post', ids: ['wip'], action: 'publish' },
      'author',
    )
    expect(res.status).toBe(403)
  })
})

describe('save: author (no content.publish) stages for review', () => {
  it('save({ create: true }) stages: { ok, staged: true, pendingId, doc }; pending source review, actor api, no instruction', async () => {
    await seed()
    const out = await write(
      'save',
      { collection: 'post', id: 'new', doc: { title: 'New' }, create: true },
      'author',
    )
    expect(Object.keys(out).sort()).toEqual([
      'doc',
      'ok',
      'pendingId',
      'staged',
    ])
    expect(out).toMatchObject({ ok: true, staged: true })
    expect(await listPending()).toEqual([
      expect.objectContaining({
        id: out.pendingId,
        type: 'create',
        source: 'review',
        actor: 'api',
      }),
    ])
    expect(await committed('new')).toBeNull()
  })

  it('save on a published doc stages (not a draft); live unchanged; the review queue shows it', async () => {
    await seed()
    const out = await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Author edit' } },
      'author',
    )
    expect(out).toMatchObject({ staged: true })
    expect(out.draft).toBeUndefined()
    expect(await liveTitle('live')).toBe('Live')
    const review = await call('reviewSnapshot', {}, 'author')
    expect(review.result.pending.map((p: { id: string }) => p.id)).toEqual([
      out.pendingId,
    ])
  })

  it('save on an unpublished doc stages too', async () => {
    await seed()
    const out = await write(
      'save',
      { collection: 'post', id: 'wip', doc: { title: 'Author edit' } },
      'author',
    )
    expect(out.staged).toBe(true)
    expect((await committed('wip'))?.title).toBe('WIP')
  })

  it('a second author save coalesces into the same pendingId, merged onto the open proposal', async () => {
    await seed()
    const first = await write(
      'save',
      {
        collection: 'post',
        id: 'wip',
        doc: { title: 'One', cover: '/a.png' },
      },
      'author',
    )
    const second = await write(
      'save',
      { collection: 'post', id: 'wip', doc: { title: 'Two' } },
      'author',
    )
    expect(second.pendingId).toBe(first.pendingId)
    // fixed in phase 4b (#4: pending mixes sources) — a same-source re-save
    // merges onto the open proposal, keeping its earlier edits.
    expect(second.doc).toMatchObject({ title: 'Two', cover: '/a.png' })
    expect((await listPending())[0]).toMatchObject({
      version: 2,
      after: { title: 'Two', cover: '/a.png' },
    })
  })

  it('a stale expectedPendingVersion is a 409', async () => {
    await seed()
    await write(
      'save',
      { collection: 'post', id: 'wip', doc: { title: 'One' } },
      'author',
    )
    const res = await call(
      'save',
      {
        collection: 'post',
        id: 'wip',
        doc: { title: 'Two' },
        expectedPendingVersion: 0,
      },
      'author',
    )
    expect(res.status).toBe(409)
  })

  it('review.autoApprove: the save is live at once, and the result reports it as live', async () => {
    await seed({ review: { autoApprove: true } })
    const out = await write(
      'save',
      { collection: 'post', id: 'wip', doc: { title: 'Auto' } },
      'author',
    )
    // fixed in phase 4a (#6: autoApprove reports staged) — the change is
    // live, so the result reports it as live.
    expect(out).toMatchObject({
      staged: false,
      doc: { title: 'Auto', _revision: 2 },
    })
    expect(out.pendingId).toBeUndefined()
    expect(await listPending()).toEqual([])
    expect((await committed('wip'))?.title).toBe('Auto')
    expect((await listAudit())[0]).toMatchObject({
      actor: 'api (approved by auto-approve)',
      decision: 'approved',
    })
  })
})

describe('mixed actors on one document', () => {
  it('an editor save on a published doc with an open author proposal is a 409 naming it; the proposal stays in review', async () => {
    await seed()
    const proposal = await write(
      'save',
      {
        collection: 'post',
        id: 'live',
        doc: { title: 'Author edit', cover: '/author.png' },
      },
      'author',
    )
    const res = await call(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Editor edit' } },
      'editor',
    )
    // fixed in phase 4b (#4: pending mixes sources) — another source's open
    // change set refuses the save until it's resolved.
    expect(res).toMatchObject({
      status: 409,
      code: 'CONFLICT',
      details: { pendingId: proposal.pendingId, source: 'review' },
    })
    expect(await listPending()).toEqual([
      expect.objectContaining({
        id: proposal.pendingId,
        source: 'review',
        version: 1,
        after: expect.objectContaining({ cover: '/author.png' }),
      }),
    ])
    const review = await call('reviewSnapshot', {}, 'editor')
    expect(review.result.pending.map((p: { id: string }) => p.id)).toEqual([
      proposal.pendingId,
    ])
  })

  it('an editor commit on an unpublished doc that changes the proposed field invalidates the author proposal; approving it is then a 404', async () => {
    await seed()
    const proposal = await write(
      'save',
      { collection: 'post', id: 'wip', doc: { title: 'Author edit' } },
      'author',
    )
    await write(
      'save',
      { collection: 'post', id: 'wip', doc: { title: 'Editor edit' } },
      'editor',
    )
    // fixed in phase 4b (#5: stale proposal after direct commit) — both
    // changed the title, so the commit invalidates the proposal.
    expect(await listPending()).toEqual([])
    expect(
      (await listAudit()).find((a) => a.decision === 'discarded'),
    ).toMatchObject({ id: proposal.pendingId, reason: 'stale' })
    const res = await call(
      'approveChange',
      { id: proposal.pendingId },
      'editor',
    )
    expect(res.status).toBe(404)
  })
})

describe('review decisions over HTTP', () => {
  it('approveChange commits and records "<proposer> (approved by <session user>)"', async () => {
    await seed()
    const proposal = await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Author edit' } },
      'author',
    )
    const res = await call(
      'approveChange',
      { id: proposal.pendingId },
      'editor',
    )
    expect(res.status).toBe(200)
    expect(res.result).toMatchObject({
      id: proposal.pendingId,
      after: { title: 'Author edit', _revision: 2 },
    })
    expect(await liveTitle('live')).toBe('Author edit')
    expect((await listAudit())[0]).toMatchObject({
      id: proposal.pendingId,
      actor: 'api (approved by editor)',
      decision: 'approved',
    })
  })

  it('approveChange({ publish: false }) commits the proposal unpublished', async () => {
    await seed()
    const proposal = await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Author edit' } },
      'author',
    )
    await call(
      'approveChange',
      { id: proposal.pendingId, publish: false },
      'editor',
    )
    expect(await committed('live')).toMatchObject({
      title: 'Author edit',
      published: false,
    })
  })

  it('rejectChange records "<proposer> (rejected by <session user>)"; live unchanged', async () => {
    await seed()
    const proposal = await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Author edit' } },
      'author',
    )
    const res = await call('rejectChange', { id: proposal.pendingId }, 'editor')
    expect(res.status).toBe(200)
    expect(await liveTitle('live')).toBe('Live')
    expect((await listAudit())[0]).toMatchObject({
      actor: 'api (rejected by editor)',
      decision: 'rejected',
    })
  })

  it('deciding needs review.decide: an author gets 403 for both', async () => {
    await seed()
    const proposal = await write(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Author edit' } },
      'author',
    )
    expect(
      (await call('approveChange', { id: proposal.pendingId }, 'author'))
        .status,
    ).toBe(403)
    expect(
      (await call('rejectChange', { id: proposal.pendingId }, 'author')).status,
    ).toBe(403)
    expect(await listPending()).toHaveLength(1)
  })
})
