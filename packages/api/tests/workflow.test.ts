import { afterEach, describe, expect, it } from 'vitest'
import {
  commitDocument,
  lifecycle,
  runScheduledPublishing,
  readDocument,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'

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
    const saved = await call('saveDoc', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Live v2', published: true },
    })
    expect(saved.status).toBe(200)
    expect(saved.result).toMatchObject({ draft: true, staged: false })
    expect((await readDocument('post', 'live'))?.title).toBe('Live')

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
    await call('saveDoc', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Draft title', published: true },
    })
    const published = await call('saveDoc', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Final title', published: true },
      publish: true,
    })
    expect(published.result).toMatchObject({ staged: false })
    expect((await readDocument('post', 'live'))?.title).toBe('Final title')
    const editing = await call('getDocument', {
      collection: 'post',
      id: 'live',
    })
    expect(editing.result.isPending).toBe(false)
  })

  it('unpublishing takes effect immediately', async () => {
    await seed()
    await call('saveDoc', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Live', published: false },
    })
    expect((await readDocument('post', 'live'))?.published).toBe(false)
  })

  it('unpublished documents commit directly', async () => {
    await seed()
    const saved = await call('saveDoc', {
      collection: 'post',
      id: 'wip',
      doc: { title: 'WIP 2', published: false },
    })
    expect(saved.result.draft).toBeUndefined()
    expect((await readDocument('post', 'wip'))?.title).toBe('WIP 2')
  })

  it('discardDraft restores the live version for editing', async () => {
    await seed()
    await call('saveDoc', {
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
    const rev = (await readDocument('post', 'live'))?._revision as number
    await commitDocument('post', 'live', {
      title: 'Someone else',
      published: true,
    })
    const saved = await call('saveDoc', {
      collection: 'post',
      id: 'live',
      doc: { title: 'Mine', published: true },
      expectedRevision: rev,
    })
    expect(saved.status).toBe(409)
    expect(saved.code).toBe('CONFLICT')
  })
})

describe('scheduled unpublish', () => {
  it('runScheduledPublishing unpublishes past unpublishAt and emits unpublish', async () => {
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
    const off = lifecycle.on((event, e) => {
      if (event === 'unpublish') events.push(e.id)
    })
    await runScheduledPublishing()
    off()
    const expired = await readDocument('post', 'expiring')
    expect(expired?.published).toBe(false)
    expect(expired?.unpublishAt).toBeUndefined()
    expect((await readDocument('post', 'later'))?.published).toBe(true)
    expect(events).toEqual(['expiring'])
  })
})
