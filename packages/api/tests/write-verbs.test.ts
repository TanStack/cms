import { afterEach, describe, expect, it } from 'vitest'
import { actInput, saveInput, writeVerbs } from '@tanstack/cms-core'
import {
  commitDocument,
  getAs,
  listAudit,
  listPending,
  systemContext,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { allOps, ops } from '../src/ops'
import { cleanup, req, setupCms } from './helpers'
import type { CmsConfig, WriteResult } from '@tanstack/cms-core'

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
  const body = (await res.json()) as {
    result?: unknown
    error?: { code: string }
  }
  return { status: res.status, result: body.result, code: body.error?.code }
}

const collections: Partial<CmsConfig> = {
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'body', label: 'Body', type: 'textarea' },
        {
          name: 'internalNotes',
          label: 'Internal notes',
          type: 'text',
          access: { read: ['editor', 'admin'] },
        },
      ],
    },
  ],
}

const live = async (id: string) =>
  (
    await getAs(systemContext('test'), {
      collection: 'post',
      id,
      staged: false,
      populate: false,
    })
  )?.doc ?? null

describe('save and act over HTTP', () => {
  it('are registry ops with the canonical bags', () => {
    expect(ops.save.input).toBe(saveInput)
    expect(ops.act.input).toBe(actInput)
    const all = allOps()
    for (const verb of writeVerbs) {
      expect(all[verb.name]?.description).toContain(verb.description)
      expect(all[`${verb.name}_${verb.noun}`]?.input).toBe(
        verb.agent ? verb.input : undefined,
      )
    }
  })

  it('save takes a patch and returns the state an editor sends back', async () => {
    setupCms(collections)
    await commitDocument('post', 'p', {
      title: 'Live',
      body: 'Body',
      published: true,
    })
    const first = await call(
      'save',
      { collection: 'post', id: 'p', doc: { title: 'Draft title' } },
      'editor',
    )
    expect(first.status).toBe(200)
    const draft = first.result as WriteResult
    expect(draft.doc).toMatchObject({ title: 'Draft title', body: 'Body' })
    expect(draft.state).toMatchObject({
      label: 'Draft',
      revision: 1,
      changeSet: { source: 'draft', version: 1 },
    })
    const stale = await call(
      'save',
      {
        collection: 'post',
        id: 'p',
        doc: { body: 'x' },
        expectedPendingVersion: 0,
      },
      'editor',
    )
    expect(stale).toMatchObject({ status: 409, code: 'CONFLICT' })
    const published = (
      await call(
        'save',
        {
          collection: 'post',
          id: 'p',
          doc: { body: 'New body' },
          publish: true,
          expectedRevision: draft.state.revision,
          expectedPendingVersion: draft.state.changeSet?.version,
        },
        'editor',
      )
    ).result as WriteResult
    expect(published.state).toMatchObject({
      label: 'Published',
      revision: 2,
      changeSet: null,
    })
    expect(await live('p')).toMatchObject({
      title: 'Draft title',
      body: 'New body',
    })
    expect((await listAudit())[0]).toMatchObject({ actor: 'api' })
  })

  it('an author’s save is a proposal an editor approves with act', async () => {
    setupCms(collections)
    await commitDocument('post', 'p', {
      title: 'Live',
      internalNotes: 'secret',
      published: true,
    })
    const proposed = (
      await call(
        'save',
        { collection: 'post', id: 'p', doc: { title: 'Proposal' } },
        'author',
      )
    ).result as WriteResult
    expect(proposed.state).toMatchObject({
      label: 'Pending Review',
      changeSet: { source: 'review' },
    })
    expect(proposed.availableActions.map((a) => a.type)).toEqual(['submit'])
    expect(proposed.doc).not.toHaveProperty('internalNotes')
    const title = async (staged?: boolean) =>
      (
        (await call('get', { collection: 'post', id: 'p', staged }, 'editor'))
          .result as { doc: { title: string } }
      ).doc.title
    expect(await title()).toBe('Proposal')
    expect(await title(false)).toBe('Live')

    expect(
      await call(
        'act',
        { collection: 'post', id: 'p', action: 'approve' },
        'author',
      ),
    ).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    const approved = await call(
      'act',
      {
        collection: 'post',
        id: 'p',
        action: 'approve',
        expectedVersion: proposed.state.changeSet?.version,
      },
      'editor',
    )
    expect(approved.result).toMatchObject({
      doc: { title: 'Proposal', _revision: 2 },
      state: { label: 'Published', changeSet: null },
    })
    expect(await listPending()).toEqual([])
    expect(await live('p')).toMatchObject({ internalNotes: 'secret' })
  })

  it('refuses anonymous writes', async () => {
    setupCms(collections)
    expect(
      await call('save', { collection: 'post', id: 'p', doc: { title: 'x' } }),
    ).toMatchObject({ status: 401 })
  })

  it('save and act are reserved operation names', async () => {
    setupCms({
      ...collections,
      ops: [
        {
          name: 'save',
          access: 'public',
          description: 'clash',
          input: saveInput,
          run: async () => null,
        },
      ],
    })
    expect(() => allOps()).toThrow(/Duplicate CMS operation name: "save"/)
  })
})
