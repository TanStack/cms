import { afterEach, describe, expect, it } from 'vitest'
import { commit, defineCms, discard, publish, stage } from '@tanstack/cms-core'
import { closeStore, systemContext, getAs } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, cookieAuth, req, setupCms } from './helpers'
import type { DocumentStateStrategy } from '@tanstack/cms-core'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(name: string, input: unknown, role?: string) {
  const res = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  // oxlint-disable-next-line typescript/no-explicit-any -- assertions probe op-specific result shapes
  const body = (await res.json()) as { result?: any; error?: { code: string } }
  return { status: res.status, result: body.result, code: body.error?.code }
}

/** Staged changes wait for a reviewer's `sign`, which commits and publishes them. */
function signoff(version = 1): DocumentStateStrategy<{ step: string }> {
  return {
    id: 'signoff',
    version,
    decide: (_ctx, doc, action) => {
      switch (action.type) {
        case 'edit':
        case 'submit':
          return { state: { step: 'waiting' }, effects: [stage()] }
        case 'sign':
          return doc.changeSet
            ? { state: { step: 'signed' }, effects: [commit(), publish()] }
            : { reject: 'Nothing to sign.' }
        case 'discard':
          return { effects: [discard()] }
        default:
          return { reject: `signoff has no "${action.type}".` }
      }
    },
    availableActions: (ctx, doc) =>
      doc.changeSet && ctx.permissions.includes('review.decide')
        ? [
            { type: 'sign', label: 'Sign off', tone: 'primary' },
            { type: 'discard', label: 'Discard', tone: 'danger' },
          ]
        : [],
    label: (state) => (state ? `Sign-off: ${state.step}` : 'Live'),
  }
}

const post = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' as const }],
}

async function stagePitch() {
  await call(
    'save',
    { collection: 'post', id: 'pitch', create: true, doc: { title: 'Pitch' } },
    'author',
  )
  const snapshot = await call('reviewSnapshot', {}, 'editor')
  return snapshot.result.pending[0] as {
    id: string
    version: number
    review: { label: string; actions: Array<{ type: string }> }
  }
}

describe('the review queue and act', () => {
  it("shows each change set's strategy label and the caller's actions", async () => {
    setupCms()
    const pitch = await stagePitch()
    expect(pitch.review).toEqual({
      label: 'Pending Review',
      actions: expect.arrayContaining([
        expect.objectContaining({ type: 'approve' }),
        expect.objectContaining({ type: 'reject' }),
      ]),
    })
    const asAuthor = await call('reviewSnapshot', {}, 'author')
    expect(
      asAuthor.result.pending[0].review.actions.map(
        (a: { type: string }) => a.type,
      ),
    ).not.toContain('approve')
  })

  it("a reviewer who can't publish approves into Approved, and a publisher publishes it", async () => {
    setupCms({ roles: { reviewer: ['content.read', 'review.decide'] } })
    const pitch = await stagePitch()
    const asReviewer = await call('reviewSnapshot', {}, 'reviewer')
    expect(
      asReviewer.result.pending[0].review.actions.map(
        (a: { type: string }) => a.type,
      ),
    ).toEqual(['approve', 'reject'])

    expect(
      await call(
        'approveChange',
        { id: pitch.id, expectedVersion: pitch.version },
        'reviewer',
      ),
    ).toMatchObject({ status: 200 })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'pitch',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    const [approved] = (await call('reviewSnapshot', {}, 'editor')).result
      .pending
    expect(approved.review).toMatchObject({
      label: 'Approved',
      actions: expect.arrayContaining([
        expect.objectContaining({ type: 'publish', label: 'Publish' }),
      ]),
    })

    expect(
      (
        await call(
          'act',
          { collection: 'post', id: 'pitch', action: 'publish' },
          'reviewer',
        )
      ).code,
    ).toBe('FORBIDDEN')
    expect(
      await call(
        'act',
        { collection: 'post', id: 'pitch', action: 'publish' },
        'editor',
      ),
    ).toMatchObject({
      status: 200,
      result: { state: { label: 'Published' } },
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'pitch',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Pitch',
      published: true,
    })
  })

  it("runs an action the strategy offers, and refuses one it doesn't", async () => {
    setupCms({ collections: [{ ...post, documentState: signoff() }] })
    const pitch = await stagePitch()
    expect(pitch.review).toMatchObject({
      label: 'Sign-off: waiting',
      actions: [{ type: 'sign' }, { type: 'discard' }],
    })

    expect(
      (
        await call(
          'act',
          { collection: 'post', id: 'pitch', action: 'sign' },
          'author',
        )
      ).code,
    ).toBe('FORBIDDEN')
    expect(
      (
        await call(
          'act',
          { collection: 'post', id: 'pitch', action: 'edit' },
          'editor',
        )
      ).code,
    ).toBe('BAD_REQUEST')
    expect(
      (
        await call(
          'act',
          {
            collection: 'post',
            id: 'pitch',
            action: 'sign',
            expectedVersion: pitch.version + 1,
          },
          'editor',
        )
      ).code,
    ).toBe('CONFLICT')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'pitch',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()

    const signed = await call(
      'act',
      {
        collection: 'post',
        id: 'pitch',
        action: 'sign',
        expectedVersion: pitch.version,
      },
      'editor',
    )
    expect(signed).toMatchObject({
      status: 200,
      result: {
        state: { label: 'Live', published: true, changeSet: null },
        doc: { title: 'Pitch', published: true },
      },
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'pitch',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Pitch',
      published: true,
    })
  })

  it('lists a stranded change set with only a discard, which a reviewer can run', async () => {
    const dataDir = setupCms({
      collections: [{ ...post, documentState: signoff(1) }],
    })
    await stagePitch()
    await closeStore()
    defineCms({
      dataDir,
      collections: [{ ...post, documentState: signoff(2) }],
      blockTypes: [],
      auth: cookieAuth,
    })

    const [stranded] = (await call('reviewSnapshot', {}, 'editor')).result
      .pending
    expect(stranded.review).toEqual({
      label: 'Stranded',
      actions: [expect.objectContaining({ type: 'discard' })],
      stranded: expect.stringContaining('signoff@1'),
    })
    expect(
      (
        await call(
          'act',
          { collection: 'post', id: 'pitch', action: 'sign' },
          'editor',
        )
      ).code,
    ).toBe('FORBIDDEN')
    expect(
      (
        await call(
          'act',
          { collection: 'post', id: 'pitch', action: 'discard' },
          'editor',
        )
      ).status,
    ).toBe(200)
    expect((await call('reviewSnapshot', {}, 'editor')).result.pending).toEqual(
      [],
    )
  })
})
