/**
 * The document state strategy executor: core's rules on every decision, the
 * built-in `review` and `direct` strategies, and per-collection overrides.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  actorOf,
  commit,
  defineCms,
  defineDocumentStateStrategy,
  defineEventHandler,
  directStrategy,
  discard,
  emit,
  normalizeSession,
  publish,
  reviewStrategy,
  stage,
  strategyKey,
} from '../src/index'
import { createSqliteStorage } from '../src/storage'
import {
  actOnDocument,
  availableDocumentActions,
  closeStore,
  commitDocument,
  documentStateLabel,
  documentStateStrategy,
  getPending,
  getStorage,
  importContent,
  listAudit,
  listPending,
  listRevisionsAs,
  listStrandedChangeSets,
  runEventDispatch,
  saveDraft,
  stageWrite,
  submitWrite,
  getAs,
} from '../src/server'
import {
  accessContext,
  agentContext,
  publicContext,
  systemContext,
} from '../src/server/access-context'
import type {
  AnyDocumentStateStrategy,
  CmsConfig,
  DocumentStateStrategy,
  Effect,
} from '../src/index'

const post: CmsConfig['collections'][number] = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'published', label: 'Published', type: 'boolean' },
  ],
}

const outbox: Array<{ type: string; actor: string; payload: unknown }> = []

async function setup(
  options: {
    documentState?: AnyDocumentStateStrategy
    postState?: AnyDocumentStateStrategy
    extra?: Partial<CmsConfig>
  } = {},
) {
  outbox.length = 0
  defineCms({
    collections: [
      {
        ...post,
        ...(options.postState ? { documentState: options.postState } : {}),
      },
      { ...post, name: 'note', label: 'Notes' },
    ],
    blockTypes: [],
    storage: createSqliteStorage({ path: ':memory:' }),
    events: { dispatch: 'manual' },
    eventHandlers: [
      'custom.flagged',
      'review.submitted',
      'review.approved',
      'document.published',
    ].map((on) =>
      defineEventHandler({
        id: `test-${on}`,
        on,
        run: ({ event }) => {
          outbox.push({
            type: event.type,
            actor: event.actor,
            payload: event.payload,
          })
        },
      }),
    ),
    ...(options.documentState ? { documentState: options.documentState } : {}),
    ...options.extra,
  })
  await getStorage()
}

async function drain() {
  await runEventDispatch({ now: '2999-01-01T00:00:00.000Z' })
  return outbox.splice(0)
}

/** A strategy whose every decision is `effects`. */
function fixed(
  effects: ReadonlyArray<Effect>,
  extra: Partial<DocumentStateStrategy> = {},
): DocumentStateStrategy {
  return defineDocumentStateStrategy({
    id: 'fixed',
    version: 1,
    decide: () => ({ effects }),
    availableActions: () => [],
    label: () => 'Fixed',
    ...extra,
  })
}

const editor = normalizeSession({
  isAuthenticated: true,
  isAdmin: false,
  role: 'editor',
  user: { id: 'eve' },
})

afterEach(closeStore)

describe('resolving the strategy', () => {
  it('defaults to review, configured from review.autoApprove', async () => {
    await setup()
    expect(strategyKey(documentStateStrategy('post'))).toBe('review@1')
    expect(documentStateStrategy('post').grants).toBeUndefined()
    await closeStore()
    await setup({ extra: { review: { autoApprove: true } } })
    expect(documentStateStrategy('post').grants).toEqual({
      publish: ['agent'],
    })
  })

  it('takes the app strategy, and a collection overrides it', async () => {
    const app = directStrategy()
    const custom = fixed([commit()])
    await setup({ documentState: app, postState: custom })
    expect(documentStateStrategy('post')).toBe(custom)
    expect(documentStateStrategy('note')).toBe(app)
  })
})

describe('direct strategy', () => {
  it('commits an agent write at once, audited as submit', async () => {
    await setup({ postState: directStrategy() })
    const result = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Now' },
      actor: 'agent',
    })
    expect(result.after).toMatchObject({ title: 'Now', _revision: 1 })
    expect(await listPending()).toEqual([])
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({ title: 'Now' })
    expect((await listAudit())[0]).toMatchObject({
      docId: 'p1',
      actor: 'agent',
      action: 'submit',
      decision: 'approved',
    })
    expect(await drain()).toEqual([])
  })

  it('still keeps drafts of published documents private', async () => {
    await setup({ postState: directStrategy() })
    await commitDocument('post', 'p1', { title: 'Live', published: true })
    await saveDraft('post', 'p1', { title: 'Draft', published: true })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'p1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Live')
    expect(await listPending()).toEqual([
      expect.objectContaining({ source: 'draft' }),
    ])
  })

  it('submitWrite reports the commit', async () => {
    await setup({ postState: directStrategy() })
    const outcome = await submitWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Now' },
      actor: 'agent',
    })
    expect(outcome.pending).toBeNull()
    expect(outcome.committed).toMatchObject({ title: 'Now' })
    expect(outcome.strategy).toBe('direct@1')
  })
})

describe('review strategy', () => {
  it('stages an agent write and emits review.submitted with the change set', async () => {
    await setup()
    const pending = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Proposal' },
      actor: 'agent',
      instruction: 'Draft it',
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(await drain()).toEqual([
      {
        type: 'review.submitted',
        actor: 'agent',
        payload: {
          pendingId: pending.id,
          type: 'create',
          source: 'agent',
          instruction: 'Draft it',
        },
      },
    ])
  })

  it('offers actions from the session permissions and labels the state', async () => {
    await setup()
    await commitDocument('post', 'p1', { title: 'Live', published: true })
    const ctx = accessContext({ session: editor, mode: 'edit' })
    expect(
      (await availableDocumentActions(ctx, 'post', 'p1')).map((a) => a.type),
    ).toEqual(['edit', 'draft'])
    expect(await documentStateLabel('post', 'p1')).toBe('Published')
    await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'update',
      doc: { title: 'Proposal', published: true },
      actor: 'agent',
    })
    expect(
      (await availableDocumentActions(ctx, 'post', 'p1')).map((a) => a.type),
    ).toEqual(['approve', 'reject', 'edit', 'draft', 'schedule'])
    expect(await documentStateLabel('post', 'p1')).toBe('Pending Review')
    expect(
      await availableDocumentActions(publicContext(), 'post', 'p1'),
    ).toEqual([])
  })

  it('approves through the generic door as the approving context', async () => {
    await setup()
    await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Proposal', published: true },
      actor: 'agent',
    })
    await drain()
    const outcome = await actOnDocument(
      accessContext({ session: editor, mode: 'edit' }),
      { collection: 'post', id: 'p1', action: { type: 'approve' } },
    )
    expect(outcome.committed).toMatchObject({ title: 'Proposal' })
    expect((await listAudit())[0]).toMatchObject({
      action: 'approve',
      decision: 'approved',
      actor: 'eve',
    })
    expect((await drain()).map((e) => `${e.type} by ${e.actor}`)).toEqual([
      'document.published by eve',
      'review.approved by eve',
    ])
  })

  it("a reviewer who can't publish approves into Approved; a publisher's publish applies it", async () => {
    await setup({
      extra: { roles: { reviewer: ['content.read', 'review.decide'] } },
    })
    await commitDocument('post', 'p1', { title: 'Live', published: true })
    await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'update',
      doc: { title: 'Proposal', published: true },
      actor: 'agent',
    })
    await drain()
    const reviewer = accessContext({
      session: normalizeSession({
        isAuthenticated: true,
        isAdmin: false,
        role: 'reviewer',
        user: { id: 'rita' },
      }),
      mode: 'edit',
    })
    const publisher = accessContext({ session: editor, mode: 'edit' })
    const offered = async (ctx: typeof reviewer) =>
      (await availableDocumentActions(ctx, 'post', 'p1')).map((a) => a.type)
    expect(await offered(reviewer)).toEqual(['approve', 'reject'])

    const approval = await actOnDocument(reviewer, {
      collection: 'post',
      id: 'p1',
      action: { type: 'approve' },
    })
    expect(approval.committed).toBeNull()
    expect(await documentStateLabel('post', 'p1')).toBe('Approved')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'p1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Live')
    expect((await listAudit())[0]).toMatchObject({
      action: 'approve',
      decision: 'transitioned',
      from: 'pending_review',
      to: 'approved',
    })
    expect((await drain()).map((e) => `${e.type} by ${e.actor}`)).toEqual([
      'review.approved by rita',
    ])
    expect(await offered(reviewer)).toEqual(['reject'])
    await expect(
      actOnDocument(reviewer, {
        collection: 'post',
        id: 'p1',
        action: { type: 'approve' },
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await offered(publisher)).toEqual([
      'publish',
      'reject',
      'edit',
      'draft',
      'schedule',
    ])

    const published = await actOnDocument(publisher, {
      collection: 'post',
      id: 'p1',
      action: { type: 'publish' },
    })
    expect(published.committed).toMatchObject({ title: 'Proposal' })
    expect(await listPending()).toEqual([])
    expect(await documentStateLabel('post', 'p1')).toBe('Published')
    expect((await listAudit())[0]).toMatchObject({
      action: 'publish',
      from: 'approved',
    })
    expect(await drain()).toEqual([])
  })

  it('a new submission sends an approved change back to Pending Review', async () => {
    await setup({
      extra: { roles: { reviewer: ['content.read', 'review.decide'] } },
    })
    const submit = (title: string) =>
      stageWrite({
        collection: 'post',
        docId: 'p1',
        type: 'create',
        doc: { title, published: true },
        actor: 'agent',
      })
    await submit('First')
    await actOnDocument(
      accessContext({
        session: normalizeSession({
          isAuthenticated: true,
          isAdmin: false,
          role: 'reviewer',
          user: { id: 'rita' },
        }),
        mode: 'edit',
      }),
      { collection: 'post', id: 'p1', action: { type: 'approve' } },
    )
    expect(await documentStateLabel('post', 'p1')).toBe('Approved')
    await submit('Second')
    expect(await documentStateLabel('post', 'p1')).toBe('Pending Review')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('an approved deletion is applied only by someone who may delete', async () => {
    await setup({
      extra: {
        roles: {
          reviewer: ['content.read', 'review.decide'],
          publisher: ['content.read', 'content.write', 'content.publish'],
        },
      },
    })
    await commitDocument('post', 'p1', { title: 'Live', published: true })
    await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'delete',
      doc: {},
      actor: 'agent',
    })
    const as = (role: string) =>
      accessContext({
        session: normalizeSession({
          isAuthenticated: true,
          isAdmin: false,
          role,
          user: { id: role },
        }),
        mode: 'edit',
      })
    const act = (role: string, type: string) =>
      actOnDocument(as(role), {
        collection: 'post',
        id: 'p1',
        action: { type },
      })
    await act('reviewer', 'approve')
    expect(
      (await availableDocumentActions(as('publisher'), 'post', 'p1')).find(
        (a) => a.type === 'publish',
      ),
    ).toBeUndefined()
    await expect(act('publisher', 'publish')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    expect(
      (await availableDocumentActions(as('editor'), 'post', 'p1')).find(
        (a) => a.type === 'publish',
      ),
    ).toMatchObject({ label: 'Delete', tone: 'danger' })
    await act('editor', 'publish')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('a publisher who approves publishes in the same decision', async () => {
    await setup()
    await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Proposal', published: true },
      actor: 'agent',
    })
    await actOnDocument(accessContext({ session: editor, mode: 'edit' }), {
      collection: 'post',
      id: 'p1',
      action: { type: 'approve' },
    })
    expect(await documentStateLabel('post', 'p1')).toBe('Published')
    expect((await listAudit())[0]).toMatchObject({ decision: 'approved' })
  })
})

describe('core rules', () => {
  it('refuses a strategy rejection, audits it with the action, and writes nothing', async () => {
    await setup({
      postState: fixed([], { decide: () => ({ reject: 'Not today.' }) }),
    })
    await expect(
      commitDocument('post', 'p1', { title: 'Nope' }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Not today.',
      details: { action: 'edit', rule: 'strategy' },
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(await listAudit()).toEqual([
      expect.objectContaining({
        docId: 'p1',
        type: 'create',
        action: 'edit',
        actor: 'human',
        decision: 'refused',
      }),
    ])
  })

  it('rule 6: refuses a decision that drops the incoming change', async () => {
    await setup({ postState: fixed([]) })
    await expect(
      commitDocument('post', 'p1', { title: 'Lost' }),
    ).rejects.toMatchObject({ details: { rule: 'drops-change' } })
    await expect(
      stageWrite({
        collection: 'post',
        docId: 'p1',
        type: 'create',
        doc: { title: 'Lost' },
        actor: 'agent',
      }),
    ).rejects.toMatchObject({ details: { rule: 'drops-change' } })
    expect(await listPending()).toEqual([])
  })

  it('rule 7: refuses emitting a document.* event', async () => {
    await setup({ postState: fixed([commit(), emit('document.published')]) })
    await expect(
      commitDocument('post', 'p1', { title: 'Forged' }),
    ).rejects.toMatchObject({ details: { rule: 'core-event' } })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(await drain()).toEqual([])
  })

  it('rule 2: a published document changes only through publish', async () => {
    let effects: ReadonlyArray<Effect> = [commit(), publish()]
    await setup({ postState: fixed([], { decide: () => ({ effects }) }) })
    await commitDocument('post', 'p1', { title: 'Live', published: true })
    effects = [commit()]
    await expect(
      commitDocument('post', 'p1', { title: 'Sneaky', published: true }),
    ).rejects.toMatchObject({ details: { rule: 'live-content' } })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'p1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Live')
  })

  it('the agent floor: an agent causes publish only when the strategy grants it', async () => {
    const effects = [commit(), publish()]
    await setup({ postState: fixed(effects) })
    const write = () =>
      stageWrite({
        collection: 'post',
        docId: 'p1',
        type: 'create',
        doc: { title: 'Agent' },
        actor: 'agent',
      })
    await expect(write()).rejects.toMatchObject({
      details: { rule: 'agent-floor' },
    })
    expect((await listAudit())[0]).toMatchObject({ decision: 'refused' })
    await closeStore()
    await setup({
      postState: fixed(effects, { grants: { publish: ['agent'] } }),
    })
    await write()
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Agent',
      published: true,
    })
  })

  it('stamps emitted events with the change set', async () => {
    await setup({
      postState: fixed([stage(), emit('custom.flagged', { reason: 'x' })]),
    })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Flag' },
      actor: 'agent',
    })
    expect(await drain()).toEqual([
      {
        type: 'custom.flagged',
        actor: 'agent',
        payload: { reason: 'x', pendingId: pending.id, type: 'create' },
      },
    ])
  })

  it('audits a stage without strategy state as staged', async () => {
    await setup({ postState: fixed([stage()]) })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Staged' },
      actor: 'agent',
    })
    expect(await listAudit()).toEqual([
      expect.objectContaining({
        docId: 'p1',
        type: 'create',
        action: 'submit',
        actor: 'agent',
        decision: 'staged',
        changeSet: pending.id,
        from: null,
        to: null,
        effects: [{ type: 'stage' }],
      }),
    ])
  })

  it('publish(revision) restores an older revision as a new live revision', async () => {
    await setup({
      postState: defineDocumentStateStrategy({
        id: 'restorer',
        version: 1,
        decide: (_ctx, _doc, action) =>
          action.type === 'restore'
            ? { effects: [publish(Number(action.input?.revision))] }
            : { effects: [commit(), publish()] },
        availableActions: () => [],
        label: () => '',
      }),
    })
    await commitDocument('post', 'p1', { title: 'One', published: true })
    await commitDocument('post', 'p1', { title: 'Two', published: true })
    const outcome = await actOnDocument(systemContext('test'), {
      collection: 'post',
      id: 'p1',
      action: { type: 'restore', input: { revision: 1 } },
    })
    expect(outcome.committed).toMatchObject({ title: 'One', _revision: 3 })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'One',
      published: true,
      _revision: 3,
    })
    expect(
      (await listRevisionsAs(systemContext('test'), 'post', 'p1')).map(
        (r) => r.revision,
      ),
    ).toEqual([3, 2, 1])
  })

  it('a refusal in the middle of an import writes none of it', async () => {
    await setup({
      postState: fixed([], {
        decide: (_ctx, doc) =>
          doc.id === 'bad'
            ? { reject: 'Not this one.' }
            : { effects: [commit()] },
      }),
    })
    await expect(
      importContent({
        format: 'tanstack-cms-export',
        version: 1,
        exportedAt: '',
        documents: [
          { collection: 'post', id: 'good', doc: { title: 'Good' } },
          { collection: 'post', id: 'bad', doc: { title: 'Bad' } },
        ],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'good',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(await listAudit()).toEqual([
      expect.objectContaining({
        docId: 'bad',
        action: 'import',
        decision: 'refused',
      }),
    ])
  })
})

describe('change-set state', () => {
  interface Legal {
    legal: boolean
    migrated?: boolean
  }

  /** Stages agent changes; `approve:legal` clears them; `approve` needs that. */
  function steps(
    version: number,
    extra: Partial<DocumentStateStrategy<Legal>> = {},
  ): DocumentStateStrategy<Legal> {
    return defineDocumentStateStrategy<Legal>({
      id: 'steps',
      version,
      decide: (_ctx, doc, action) => {
        const state = doc.changeSet?.workflow?.state
        if (action.type === 'approve:legal')
          return { effects: [], state: { ...state, legal: true } }
        if (action.type === 'approve')
          return state?.legal
            ? { effects: [commit(), publish()] }
            : { reject: 'Legal has not cleared this.' }
        if (action.type === 'discard') return { effects: [discard()] }
        if (action.type === 'edit') return { effects: [commit(), publish()] }
        return { effects: [stage()], state: { legal: false } }
      },
      availableActions: () => [],
      label: (state) => (state?.legal ? 'Cleared' : 'Needs legal'),
      ...extra,
    })
  }

  const dirs: Array<string> = []
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true })
  })
  function fileStorage() {
    const dir = mkdtempSync(join(tmpdir(), 'cms-state-'))
    dirs.push(dir)
    const path = join(dir, 'cms.db')
    return () => createSqliteStorage({ path })
  }

  async function stageProposal(): Promise<string> {
    await commitDocument('post', 'p1', { title: 'Live', published: true })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'update',
      doc: { title: 'Proposal', published: true },
      actor: 'agent',
    })
    return pending.id
  }

  it('stores the decided state on the change set and audits a state-only decision as transitioned', async () => {
    await setup({ postState: steps(1) })
    const id = await stageProposal()
    expect(await getPending(id)).toMatchObject({
      version: 1,
      workflow: { strategy: 'steps@1', state: { legal: false } },
    })
    expect(await documentStateLabel('post', 'p1')).toBe('Needs legal')

    await expect(
      actOnDocument(systemContext('test'), {
        collection: 'post',
        id: 'p1',
        action: { type: 'approve' },
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await actOnDocument(systemContext('test'), {
      collection: 'post',
      id: 'p1',
      action: { type: 'approve:legal' },
    })
    expect(await getPending(id)).toMatchObject({
      version: 2,
      workflow: { strategy: 'steps@1', state: { legal: true } },
    })
    expect(await documentStateLabel('post', 'p1')).toBe('Cleared')
    expect((await listAudit())[0]).toMatchObject({
      changeSet: id,
      action: 'approve:legal',
      decision: 'transitioned',
      from: { legal: false },
      to: { legal: true },
      effects: [],
    })

    await actOnDocument(systemContext('test'), {
      collection: 'post',
      id: 'p1',
      action: { type: 'approve' },
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Proposal',
      _revision: 2,
    })
    expect(
      (await listAudit()).find((a) => a.decision === 'approved'),
    ).toMatchObject({
      id,
      changeSet: id,
      from: { legal: true },
      to: null,
      effects: [{ type: 'commit' }, { type: 'publish' }],
    })
  })

  it('upgrades state from an older version with migrate', async () => {
    const storage = fileStorage()
    await setup({ postState: steps(1), extra: { storage: storage() } })
    const id = await stageProposal()
    await actOnDocument(systemContext('test'), {
      collection: 'post',
      id: 'p1',
      action: { type: 'approve:legal' },
    })
    await closeStore()

    await setup({
      postState: steps(2, {
        migrate: ({ version, state }) =>
          version === 1
            ? { state: { ...(state as Legal), migrated: true } }
            : { stranded: `unknown version ${version}` },
      }),
      extra: { storage: storage() },
    })
    expect(await listStrandedChangeSets()).toEqual([])
    await actOnDocument(systemContext('test'), {
      collection: 'post',
      id: 'p1',
      action: { type: 'approve' },
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'p1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Proposal')
    expect(
      (await listAudit()).find((a) => a.decision === 'approved'),
    ).toMatchObject({ id, from: { legal: true, migrated: true } })
  })

  it('strands a change set it cannot read, refuses decisions on it, and still discards it', async () => {
    const storage = fileStorage()
    await setup({ postState: steps(1), extra: { storage: storage() } })
    const id = await stageProposal()
    await closeStore()

    await setup({ postState: steps(2), extra: { storage: storage() } })
    expect(await listStrandedChangeSets()).toEqual([
      {
        pending: expect.objectContaining({ id }),
        reason: expect.stringContaining('steps@1'),
      },
    ])
    await expect(
      actOnDocument(systemContext('test'), {
        collection: 'post',
        id: 'p1',
        action: { type: 'approve:legal' },
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      details: expect.objectContaining({ rule: 'stranded' }),
    })
    expect((await listAudit())[0]).toMatchObject({
      changeSet: id,
      decision: 'refused',
      reason: expect.stringContaining('steps@1'),
    })

    await actOnDocument(systemContext('test'), {
      collection: 'post',
      id: 'p1',
      action: { type: 'discard' },
    })
    expect(await listPending()).toEqual([])
    expect(await listStrandedChangeSets()).toEqual([])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'p1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Live')
  })
})

describe('actorOf', () => {
  it('maps each access context to an actor type', () => {
    expect(actorOf(publicContext())).toEqual({
      type: 'public',
      id: 'public',
      roles: [],
    })
    expect(actorOf(accessContext({ session: editor }))).toEqual({
      type: 'user',
      id: 'eve',
      roles: ['editor'],
    })
    expect(actorOf(agentContext({ agent: 'mcp:enrich' }))).toMatchObject({
      type: 'agent',
      id: 'mcp:enrich',
    })
    expect(
      actorOf(agentContext({ agent: 'mcp:enrich', session: editor })),
    ).toEqual({ type: 'agent', id: 'mcp:enrich', roles: ['editor'] })
    expect(actorOf(systemContext('seed')).type).toBe('system')
    expect(
      actorOf(systemContext('scheduled publishing', { actor: 'scheduler' })),
    ).toMatchObject({ type: 'scheduler' })
    expect(actorOf(systemContext('seed', { actor: 'import' }))).toMatchObject({
      type: 'import',
      id: 'seed',
    })
  })
})

describe('built-in strategies, without core', () => {
  it('review routes a submit through the queue unless auto-approved', async () => {
    const view = {
      collection: 'post',
      id: 'p1',
      live: null,
      changeSet: null,
    }
    const ctx = agentContext({ agent: 'agent' })
    const submit = {
      type: 'submit',
      patch: { title: 'x' },
      input: { change: 'create', source: 'agent' },
    }
    expect(await reviewStrategy().decide(ctx, view, submit)).toEqual({
      state: 'pending_review',
      effects: [stage(), emit('review.submitted', { source: 'agent' })],
    })
    const auto = await reviewStrategy({ autoApprove: true }).decide(
      ctx,
      view,
      submit,
    )
    expect('effects' in auto && auto.effects?.map((e) => e.type)).toEqual([
      'stage',
      'commit',
      'emit',
    ])
  })
})
