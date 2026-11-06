import { afterEach, describe, expect, it } from 'vitest'
import {
  commitDocument,
  onCmsEvent,
  runScheduledPublishing,
  stageWrite,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, moveLiveUnder, req, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(name: string, input: unknown, role = 'editor') {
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
    error?: { code: string }
  }
  return { status: res.status, result: body.result, code: body.error?.code }
}

async function seed() {
  setupCms()
  await commitDocument('post', 'live', { title: 'Live', published: true })
  await commitDocument('post', 'wip', { title: 'WIP', published: false })
}

describe('drafts of published documents', () => {
  it('saving a live document keeps the live version and stores a draft', async () => {
    await seed()
    const saved = await call('save', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Live v2', published: true },
    })
    expect(saved.status).toBe(200)
    expect(saved.result).toMatchObject({
      state: { changeSet: { source: 'draft' } },
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'live',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Live')

    const editing = await call('getDocument', {
      collection: 'post',
      id: 'live',
    })
    expect(editing.result).toMatchObject({
      doc: { title: 'Live v2' },
      pendingSource: 'draft',
      livePublished: true,
    })

    const review = await call('reviewSnapshot', {})
    expect(review.result.pending).toEqual([])
  })

  it('publish: true commits and clears the draft', async () => {
    await seed()
    await call('save', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Draft title', published: true },
    })
    const published = await call('save', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Final title', published: true },
      publish: true,
    })
    expect(published.result).toMatchObject({ state: { changeSet: null } })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'live',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Final title')
    const editing = await call('getDocument', {
      collection: 'post',
      id: 'live',
    })
    expect(editing.result.isPending).toBe(false)
  })

  it('unpublishing takes effect immediately', async () => {
    await seed()
    await call('save', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Live', published: false },
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'live',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(false)
  })

  it('unpublished documents commit directly', async () => {
    await seed()
    const saved = await call('save', {
      collection: 'post',
      id: 'wip',
      doc: { title: 'WIP 2', published: false },
    })
    expect(saved.result.state.changeSet).toBeNull()
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'wip',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('WIP 2')
  })

  it('discardDraft restores the live version for editing', async () => {
    await seed()
    await call('save', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Scrap', published: true },
    })
    expect(
      (await call('discardDraft', { collection: 'post', id: 'live' }, 'author'))
        .status,
    ).toBe(403)
    const discarded = await call('discardDraft', {
      collection: 'post',
      id: 'live',
    })
    expect(discarded.result).toEqual({ ok: true })
    const editing = await call('getDocument', {
      collection: 'post',
      id: 'live',
    })
    expect(editing.result.doc.title).toBe('Live')
    expect(editing.result.isPending).toBe(false)
  })

  it('stale drafts are rejected by optimistic concurrency', async () => {
    await seed()
    const rev = (
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'live',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    )?._revision as number
    await commitDocument('post', 'live', {
      title: 'Someone else',
      published: true,
    })
    const saved = await call('save', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Mine', published: true },
      expectedRevision: rev,
    })
    expect(saved.status).toBe(409)
    expect(saved.code).toBe('CONFLICT')
  })
})

describe('approving stale proposals', () => {
  it('approveChange returns 409 until forced', async () => {
    await seed()
    const pending = await stageWrite({
      collection: 'post',
      docId: 'wip',
      type: 'update',
      doc: { title: 'Agent', published: false },
      actor: 'mcp',
    })
    await moveLiveUnder('post', 'wip', { title: 'Human' })

    const stale = await call('approveChange', { id: pending.id })
    expect(stale.status).toBe(409)
    expect(stale.code).toBe('CONFLICT')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'wip',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Human')

    const forced = await call('approveChange', { id: pending.id, force: true })
    expect(forced.status).toBe(200)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'wip',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Agent')
  })
})

describe('scheduled unpublish', () => {
  it('runScheduledPublishing unpublishes past unpublishAt and emits document.unpublished', async () => {
    await seed()
    await commitDocument('post', 'expiring', {
      title: 'Expiring',
      published: true,
      unpublishAt: '2020-01-01T00:00:00.000Z',
    })
    await commitDocument('post', 'later', {
      title: 'Later',
      published: true,
      unpublishAt: '2999-01-01T00:00:00.000Z',
    })
    const events: Array<string> = []
    const off = onCmsEvent((e) => {
      if (e.event === 'document.unpublished') events.push(e.id)
    })
    await runScheduledPublishing()
    off()
    const expired =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'expiring',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(expired?.published).toBe(false)
    expect(expired?.unpublishAt).toBeUndefined()
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'later',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(true)
    expect(events).toEqual(['expiring'])
  })
})
