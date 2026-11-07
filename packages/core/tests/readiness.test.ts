import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, normalizeSession } from '../src/index'
import type { CmsConfig } from '../src/index'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import type { StorageAdapter } from '../src/storage'
import {
  approve,
  closeStore,
  commitDocument,
  deleteDocument,
  getStorage,
  listAudit,
  listPending,
  onCmsEvent,
  reject,
  runScheduledPublishing,
  stageWrite,
  saveDraft,
  runOp,
  systemContext,
  getAs,
  listAs,
} from '../src/server'

const post: CmsConfig['collections'][number] = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
}

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function setup(extra: Partial<CmsConfig> = {}) {
  defineCms({
    collections: [post],
    blockTypes: [],
    storage: createPgliteStorage(),
    ...extra,
  })
  await getStorage()
}

afterEach(closeStore)

describe('1.0 workflow invariants', () => {
  it('coalesces simultaneous proposals into one pending slot', async () => {
    await setup()
    const results = await Promise.all(
      ['First', 'Second'].map((title) =>
        stageWrite({
          collection: 'post',
          docId: 'one',
          type: 'create',
          doc: { title },
          actor: title,
        }),
      ),
    )
    expect(results[0]?.id).toBe(results[1]?.id)
    expect(await listPending()).toHaveLength(1)
  })

  it('keeps per-collection writable adapters inside their own transaction', async () => {
    await setup({
      collections: [
        { ...post, storage: createPgliteStorage() },
      ],
    })
    const proposals = await Promise.all(
      ['First', 'Second'].map((title) =>
        stageWrite({
          collection: 'post',
          docId: 'one',
          type: 'create',
          doc: { title },
          actor: title,
        }),
      ),
    )
    expect(proposals[0]?.id).toBe(proposals[1]?.id)
    const storage = await getStorage()
    expect(storage.transactionMode).toBe('composite')
    await expect(
      storage.transaction(async (tx) => {
        await tx.deletePending(proposals[0]!.id)
        throw new Error('rollback secondary')
      }),
    ).rejects.toThrow('rollback secondary')
    expect(await listPending()).toHaveLength(1)
  })

  it('routes aggregation to collection transactions and falls back for custom adapters', async () => {
    const secondary: StorageAdapter = createPgliteStorage()
    // Simulate an existing custom adapter that has not adopted aggregation.
    secondary.count = undefined
    secondary.groupBy = undefined
    await setup({ collections: [{ ...post, storage: secondary }] })
    const storage = await getStorage()
    await storage.transaction(async (tx) => {
      await tx.putDocument(
        {
          collection: 'post',
          id: 'one',
          doc: { title: 'One' },
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          title: 'One',
          published: true,
          locale: 'en',
          slug: null,
          publishAt: null,
          unpublishAt: null,
          deletedAt: null,
        },
      )
      expect(await tx.count?.('post', { publishedOnly: true })).toBe(1)
      expect(await tx.groupBy?.('post', 'published')).toEqual([
        { value: true, count: 1 },
      ])
    })
    expect(await storage.count?.('post')).toBe(1)
    expect(await storage.groupBy?.('post', 'locale')).toEqual([
      { value: 'en', count: 1 },
    ])
  })

  it('does not approve a rejected proposal, even with force', async () => {
    const entered = gate()
    const release = gate()
    await setup({
      collections: [
        {
          ...post,
          hooks: {
            postValidate: async () => {
              entered.resolve()
              await release.promise
            },
          },
        },
      ],
    })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'one',
      type: 'create',
      doc: { title: 'Rejected' },
      actor: 'agent',
    })
    const approving = approve(pending.id, { force: true })
    const failed = expect(approving).rejects.toMatchObject({ code: 'CONFLICT' })
    await entered.promise
    await reject(pending.id)
    release.resolve()
    await failed
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'one',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect((await listAudit()).map((entry) => entry.action)).toEqual([
      'reject',
      'submit',
    ])
  })

  it('does not commit an old proposal after it was replaced during approval', async () => {
    const entered = gate()
    const release = gate()
    await setup({
      collections: [
        {
          ...post,
          hooks: {
            postValidate: async () => {
              entered.resolve()
              await release.promise
            },
          },
        },
      ],
    })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'one',
      type: 'create',
      doc: { title: 'Old' },
      actor: 'agent',
    })
    const approving = approve(pending.id)
    const failed = expect(approving).rejects.toMatchObject({ code: 'CONFLICT' })
    await entered.promise
    await stageWrite({
      collection: 'post',
      docId: 'one',
      type: 'create',
      doc: { title: 'New' },
      actor: 'agent',
    })
    release.resolve()
    await failed
    expect((await listPending())[0]?.after.title).toBe('New')
  })

  it('rejects decisions from a review screen that loaded an older proposal version', async () => {
    await setup()
    const first = await stageWrite({
      collection: 'post',
      docId: 'one',
      type: 'create',
      doc: { title: 'First' },
      actor: 'agent',
    })
    const second = await stageWrite({
      collection: 'post',
      docId: 'one',
      type: 'create',
      doc: { title: 'Second' },
      actor: 'agent',
    })
    expect(second.version).toBe(2)
    await expect(
      approve(first.id, { expectedVersion: first.version, force: true }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(
      reject(first.id, { expectedVersion: first.version }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await approve(second.id, { expectedVersion: second.version })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'one',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Second')
  })

  it('detects simultaneous edits to the same unpublished draft', async () => {
    await setup()
    const live = await commitDocument('post', 'one', {
      title: 'Live',
      published: true,
    })
    const results = await Promise.allSettled(
      ['First', 'Second'].map((title) =>
        saveDraft(
          'post',
          'one',
          { title, published: true },
          {
            expectedRevision: live._revision as number,
            expectedPendingVersion: 0,
          },
        ),
      ),
    )
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'one',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Live')
  })

  it('lets agents read the latest draft but not edit over it while it is open', async () => {
    await setup({
      collections: [
        {
          ...post,
          fields: [
            ...post.fields,
            { name: 'body', label: 'Body', type: 'text' },
          ],
        },
      ],
    })
    await commitDocument('post', 'one', {
      title: 'Live',
      body: 'Live body',
      published: true,
    })
    const draft = await saveDraft('post', 'one', {
      title: 'Human draft',
      body: 'Draft body',
      published: true,
    })
    expect(
      await runOp(
        'read_document',
        { collection: 'post', id: 'one' },
        'agent',
        systemContext('test'),
      ),
    ).toMatchObject({ title: 'Human draft' })
    await expect(
      runOp(
        'save_document',
        { collection: 'post', id: 'one', doc: { body: 'Agent body' } },
        'agent',
        systemContext('test'),
      ),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { pendingId: draft.id, source: 'draft' },
    })
    expect(await listPending()).toEqual([
      expect.objectContaining({
        id: draft.id,
        source: 'draft',
        after: expect.objectContaining({ body: 'Draft body' }),
      }),
    ])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'one',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.body,
    ).toBe('Live body')
  })

  it('rechecks ownership when forced approval commits after an ownership change', async () => {
    const entered = gate()
    const release = gate()
    await setup({
      collections: [
        {
          ...post,
          fields: [
            ...post.fields,
            { name: 'owner', label: 'Owner', type: 'text' },
          ],
          access: {
            update: ({ session, doc }) => doc?.owner === session.user?.id,
          },
          hooks: {
            postValidate: async ({ actor }) => {
              if (actor === 'agent') {
                entered.resolve()
                await release.promise
              }
            },
          },
        },
      ],
    })
    await commitDocument('post', 'one', { title: 'Original', owner: 'alice' })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'one',
      type: 'update',
      doc: { title: 'Proposal', owner: 'alice' },
      actor: 'agent',
    })
    const session = normalizeSession({ id: 'alice', role: 'editor' })
    const approving = approve(pending.id, { force: true, session })
    const failed = expect(approving).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await entered.promise
    // A direct commit would rebase or invalidate the proposal; change the
    // owner underneath it so only the ownership recheck can refuse.
    const storage = await getStorage()
    await storage.transaction(async (tx) => {
      const live = (await tx.getDocument('post', 'one'))!
      const { collection, id, doc, updatedAt, ...index } = live
      await tx.putDocument(
        { collection, id, doc: { ...doc, owner: 'bob' }, updatedAt },
        index,
      )
    })
    release.resolve()
    await failed
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'one',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.owner,
    ).toBe('bob')
  })

  it('refuses referenced deletes on approval unless explicitly forced', async () => {
    await setup({
      collections: [
        { ...post, name: 'author' },
        {
          ...post,
          fields: [
            ...post.fields,
            {
              name: 'author',
              label: 'Author',
              type: 'relation',
              collection: 'author',
            },
          ],
        },
      ],
    })
    await commitDocument('author', 'ann', { title: 'Ann' })
    const pending = await deleteDocument('author', 'ann', { stage: true })
    if (typeof pending === 'boolean') throw new Error('Expected a proposal')
    await commitDocument('post', 'one', { title: 'One', author: 'ann' })
    await expect(approve(pending.id, { force: true })).rejects.toMatchObject({
      code: 'CONFLICT',
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'author',
          id: 'ann',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
    await approve(pending.id, { forceDelete: true })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'author',
          id: 'ann',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('soft-deletes (trashes) a document when an approved proposal deletes one', async () => {
    await setup()
    await commitDocument('post', 'en', {
      title: 'English',
      translations: { fr: 'fr' },
    })
    await commitDocument('post', 'fr', {
      title: 'French',
      translationOf: 'en',
      locale: 'fr',
    })
    const pending = await deleteDocument('post', 'fr', { stage: true })
    if (typeof pending === 'boolean') throw new Error('Expected a proposal')
    await approve(pending.id)
    // The trashed translation leaves normal reads but is retained; its link on
    // the canonical is kept intact so a restore brings it back.
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'fr',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'en',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.translations,
    ).toEqual({
      fr: 'fr',
    })
  })

  it('protects relations from pending creates during reviewed deletion', async () => {
    await setup({
      collections: [
        { ...post, name: 'author' },
        {
          ...post,
          fields: [
            ...post.fields,
            {
              name: 'author',
              label: 'Author',
              type: 'relation',
              collection: 'author',
            },
          ],
        },
      ],
    })
    await commitDocument('author', 'ann', { title: 'Ann' })
    const deletion = await deleteDocument('author', 'ann', { stage: true })
    if (typeof deletion === 'boolean') throw new Error('Expected a proposal')
    await stageWrite({
      collection: 'post',
      docId: 'new',
      type: 'create',
      doc: { title: 'Pending', author: 'ann' },
      actor: 'agent',
    })
    await expect(approve(deletion.id)).rejects.toMatchObject({
      code: 'CONFLICT',
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'author',
          id: 'ann',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
  })

  it('allows only one concurrent singleton create', async () => {
    await setup({ collections: [{ ...post, isSingleton: true }] })
    const results = await Promise.allSettled(
      ['one', 'two'].map((id) => commitDocument('post', id, { title: id })),
    )
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'post',
          populate: false,
        })
      ).total,
    ).toBe(1)
  })

  it('publishes once when two schedule sweeps race', async () => {
    const release = gate()
    let calls = 0
    await setup({
      collections: [
        {
          ...post,
          hooks: {
            postValidate: async ({ actor }) => {
              if (actor !== 'scheduler') return
              if (++calls === 2) release.resolve()
              await release.promise
            },
          },
        },
      ],
    })
    await commitDocument('post', 'one', {
      title: 'Scheduled',
      publishAt: '2098-01-01T00:00:00.000Z',
      published: false,
    })
    const events: Array<string> = []
    const stop = onCmsEvent((event) => {
      events.push(event.event)
    })
    try {
      const results = await Promise.all([
        runScheduledPublishing('2099-01-01T00:00:00.000Z'),
        runScheduledPublishing('2099-01-01T00:00:00.000Z'),
      ])
      expect(results.flat()).toHaveLength(1)
      expect(
        (
          (
            await getAs(systemContext('test'), {
              collection: 'post',
              id: 'one',
              staged: false,
              populate: false,
            })
          )?.doc ?? null
        )?._revision,
      ).toBe(2)
      expect(events).toEqual(['document.updated', 'document.published'])
    } finally {
      stop()
    }
  })

  it('does not overwrite an edit while a schedule sweep is in its hook', async () => {
    const entered = gate()
    const release = gate()
    await setup({
      collections: [
        {
          ...post,
          hooks: {
            postValidate: async ({ actor }) => {
              if (actor !== 'scheduler') return
              entered.resolve()
              await release.promise
            },
          },
        },
      ],
    })
    await commitDocument('post', 'one', {
      title: 'Scheduled',
      publishAt: '2098-01-01T00:00:00.000Z',
      published: false,
    })
    const sweep = runScheduledPublishing('2099-01-01T00:00:00.000Z')
    await entered.promise
    await commitDocument('post', 'one', {
      title: 'Newer edit',
      published: false,
    })
    release.resolve()
    expect(await sweep).toEqual([])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'one',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Newer edit')
  })

  it('validates the final document returned by postValidate', async () => {
    await setup({
      collections: [
        { ...post, hooks: { postValidate: () => ({ title: 42 }) } },
      ],
    })
    await expect(
      commitDocument('post', 'one', { title: 'Valid' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'one',
      type: 'create',
      doc: { title: 'Valid' },
      actor: 'agent',
    })
    await expect(approve(pending.id)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'one',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })
})
