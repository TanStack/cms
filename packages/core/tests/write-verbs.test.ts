import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  agentToolName,
  createCms,
  defineCollection,
  normalizeSession,
  opSchemas,
  saveInput,
  writeVerbs,
} from '../src/index'
import {
  actAs,
  closeStore,
  commitDocument,
  listPending,
  runOp,
  saveAs,
  getAs,
} from '../src/server'
import {
  accessContext,
  publicContext,
  systemContext,
} from '../src/server/access-context'
import { cmsAs } from '../src/server/cms-as'
import type { Cms, CmsConfig, WriteResult } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const as = (role: string) =>
  normalizeSession({
    isAuthenticated: true,
    isAdmin: role === 'admin',
    user: { id: `u-${role}`, name: role, role },
  })

const user = (role: string) =>
  accessContext({ session: as(role), mode: 'edit' })

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'body', label: 'Body', type: 'textarea' },
    { name: 'rank', label: 'Rank', type: 'number', defaultValue: 3 },
  ],
})

function config(): CmsConfig {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-write-verbs-'))
  dirs.push(dataDir)
  return { dataDir, collections: [post], blockTypes: [] }
}

async function withCms(fn: (cms: Cms) => Promise<void>): Promise<void> {
  const cms = createCms(config())
  await cms.run(() => fn(cms))
}

const types = (result: WriteResult) =>
  result.availableActions.map((a) => a.type)

describe('the write registry', () => {
  it('derives the agent tool from the canonical verbs; act is not an agent tool', () => {
    expect(writeVerbs.map((v) => v.name)).toEqual(['save', 'act'])
    const tool = (name: string) => opSchemas.find((s) => s.name === name)
    expect(tool('save_document')).toMatchObject({
      kind: 'write',
      inputSchema: saveInput,
    })
    expect(writeVerbs.filter((v) => v.agent).map(agentToolName)).toEqual([
      'save_document',
    ])
    expect(tool('act_document')).toBeUndefined()
    expect(tool('create_document')).toBeUndefined()
    expect(tool('update_document')).toBeUndefined()
  })
})

describe('saveAs', () => {
  it('a publisher creates live, keeps a draft of a published document, and publishes on request', async () => {
    await withCms(async () => {
      const editor = user('editor')
      const created = await saveAs(editor, {
        collection: 'post',
        id: 'hello',
        doc: { title: 'Hello', published: true },
        create: true,
      })
      expect(created).toMatchObject({
        id: 'hello',
        collection: 'post',
        doc: { title: 'Hello', rank: 3, published: true, _revision: 1 },
        state: {
          label: 'Published',
          published: true,
          revision: 1,
          changeSet: null,
        },
      })
      expect(types(created)).toContain('edit')

      const drafted = await saveAs(editor, {
        collection: 'post',
        id: 'hello',
        doc: { body: 'Draft body' },
        expectedRevision: created.state.revision,
      })
      expect(drafted.doc).toMatchObject({ title: 'Hello', body: 'Draft body' })
      expect(drafted.state).toMatchObject({
        label: 'Draft',
        revision: 1,
        changeSet: { source: 'draft', version: 1 },
      })
      expect(types(drafted)).toEqual(
        expect.arrayContaining(['edit', 'draft', 'discard']),
      )

      // A second patch merges onto the draft, as an editor's next submit does.
      const published = await saveAs(editor, {
        collection: 'post',
        id: 'hello',
        doc: { title: 'Hello again' },
        publish: true,
        expectedRevision: drafted.state.revision,
        expectedPendingVersion: drafted.state.changeSet?.version,
      })
      expect(published.doc).toMatchObject({
        title: 'Hello again',
        body: 'Draft body',
        _revision: 2,
      })
      expect(published.state).toMatchObject({
        label: 'Published',
        revision: 2,
        changeSet: null,
      })
    })
  })

  it('refuses a stale revision or change set version, and create on an existing document', async () => {
    await withCms(async () => {
      const editor = user('editor')
      await commitDocument('post', 'p', { title: 'Live', published: true })
      await expect(
        saveAs(editor, {
          collection: 'post',
          id: 'p',
          doc: { title: 'x' },
          expectedRevision: 0,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(
        saveAs(editor, {
          collection: 'post',
          id: 'p',
          doc: { title: 'x' },
          create: true,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await saveAs(editor, { collection: 'post', id: 'p', doc: { body: 'd' } })
      await expect(
        saveAs(editor, {
          collection: 'post',
          id: 'p',
          doc: { body: 'e' },
          expectedPendingVersion: 0,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
    })
  })

  it('an author submits for review; a re-save merges onto the proposal', async () => {
    await withCms(async () => {
      const author = user('author')
      await commitDocument('post', 'p', { title: 'Live', published: true })
      const first = await saveAs(author, {
        collection: 'post',
        id: 'p',
        doc: { title: 'Proposed' },
      })
      expect(first.state).toMatchObject({
        label: 'Pending Review',
        published: true,
        revision: 1,
        changeSet: { source: 'review', version: 1 },
      })
      expect(types(first)).toEqual(['submit'])
      const second = await saveAs(author, {
        collection: 'post',
        id: 'p',
        doc: { body: 'More' },
        expectedPendingVersion: first.state.changeSet?.version,
      })
      expect(second.doc).toMatchObject({ title: 'Proposed', body: 'More' })
      expect(second.state.changeSet).toMatchObject({
        id: first.state.changeSet?.id,
        version: 2,
      })
      expect(
        (
          (
            await getAs(systemContext('test'), {
              collection: 'post',
              id: 'p',
              staged: false,
              populate: false,
            })
          )?.doc ?? null
        )?.title,
      ).toBe('Live')
    })
  })

  it('an agent’s save is staged even with publish rights; publish is ignored', async () => {
    await withCms(async () => {
      await commitDocument('post', 'p', { title: 'Live', published: true })
      const bot = accessContext({
        session: as('editor'),
        agent: 'bot',
        mode: 'edit',
      })
      const saved = await saveAs(bot, {
        collection: 'post',
        id: 'p',
        doc: { title: 'Bot edit' },
        publish: true,
      })
      expect(saved.state).toMatchObject({
        label: 'Pending Review',
        revision: 1,
        changeSet: { source: 'agent' },
      })
      expect((await listPending())[0]).toMatchObject({ actor: 'bot' })
    })
  })

  it('serves save_document as an agent tool that always stages', async () => {
    await withCms(async () => {
      const saved = (await runOp(
        'save_document',
        { collection: 'post', id: 'new-one', doc: { title: 'New' } },
        'mcp',
        systemContext('test'),
      )) as WriteResult
      expect(saved).toMatchObject({
        id: 'new-one',
        doc: { title: 'New', rank: 3 },
        state: { label: 'Pending Review', changeSet: { source: 'agent' } },
      })
      expect((await listPending())[0]).toMatchObject({
        actor: 'mcp',
        type: 'create',
      })
      expect(
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'new-one',
            staged: false,
            populate: false,
          })
        )?.doc ?? null,
      ).toBeNull()
    })
  })

  it('reports an auto-approved save as live', async () => {
    const cms = createCms({ ...config(), review: { autoApprove: true } })
    await cms.run(async () => {
      const bot = accessContext({
        session: as('author'),
        agent: 'bot',
        mode: 'edit',
      })
      const saved = await saveAs(bot, {
        collection: 'post',
        id: 'auto',
        doc: { title: 'Auto', published: true },
      })
      expect(saved).toMatchObject({
        doc: { title: 'Auto' },
        state: { label: 'Published', published: true, changeSet: null },
      })
      expect(await listPending()).toEqual([])
    })
  })

  it('refuses a public visitor', async () => {
    await withCms(async () => {
      await expect(
        saveAs(publicContext(), {
          collection: 'post',
          id: 'p',
          doc: { title: 'x' },
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })
  })
})

describe('get with staged: false', () => {
  it('reads the committed document a write must see, on every surface', async () => {
    await withCms(async (cms) => {
      await commitDocument('post', 'p', { title: 'Live', published: true })
      await commitDocument('post', 'u', { title: 'Unpublished' })
      await saveAs(user('author'), {
        collection: 'post',
        id: 'p',
        doc: { title: 'Proposed' },
      })
      await saveAs(user('author'), {
        collection: 'post',
        id: 'idea',
        doc: { title: 'Idea' },
      })
      const db = cmsAs(cms, user('editor'))
      const title = async (id: string, staged?: boolean) =>
        (await db.get({ collection: 'post', id, staged }))?.doc.title ?? null

      expect(await title('p')).toBe('Proposed')
      expect(await title('p', false)).toBe('Live')
      expect(await title('idea')).toBe('Idea')
      expect(await title('idea', false)).toBeNull()
      expect(await title('u', false)).toBe('Unpublished')

      const system = cmsAs(cms, systemContext('test'))
      const committed = await system.get({
        collection: 'post',
        id: 'p',
        staged: false,
      })
      expect(committed?.doc).toMatchObject({ title: 'Live', _revision: 1 })

      const live = cmsAs(cms, publicContext())
      expect(
        (await live.get({ collection: 'post', id: 'p', staged: false }))?.doc
          .title,
      ).toBe('Live')
      expect(
        await live.get({ collection: 'post', id: 'u', staged: false }),
      ).toBeNull()

      const tool = (await runOp(
        'get_document',
        { collection: 'post', id: 'p', staged: false },
        'mcp',
        systemContext('test'),
      )) as { doc: { title: string } }
      expect(tool.doc.title).toBe('Live')
    })
  })
})

describe('actAs', () => {
  it('runs an offered action and reports the new state', async () => {
    await withCms(async (cms) => {
      await commitDocument('post', 'p', { title: 'Live', published: true })
      const proposed = await saveAs(user('author'), {
        collection: 'post',
        id: 'p',
        doc: { title: 'Proposed' },
      })
      await expect(
        actAs(user('author'), {
          collection: 'post',
          id: 'p',
          action: 'approve',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        actAs(user('editor'), { collection: 'post', id: 'p', action: 'edit' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        actAs(user('editor'), {
          collection: 'post',
          id: 'p',
          action: 'approve',
          expectedVersion: 7,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })

      const approved = await cmsAs(cms, user('editor')).act({
        collection: 'post',
        id: 'p',
        action: 'approve',
        expectedVersion: proposed.state.changeSet?.version,
      })
      expect(approved).toMatchObject({
        doc: { title: 'Proposed', _revision: 2 },
        state: { label: 'Published', revision: 2, changeSet: null },
      })
      expect(approved.availableActions.map((a) => a.type)).toContain('edit')
    })
  })

  it('a rejected create leaves no document', async () => {
    await withCms(async (cms) => {
      await saveAs(user('author'), {
        collection: 'post',
        id: 'idea',
        doc: { title: 'Idea' },
      })
      const rejected = await cmsAs(cms, user('editor')).act({
        collection: 'post',
        id: 'idea',
        action: 'reject',
        reason: 'Not now',
      })
      expect(rejected).toMatchObject({
        doc: null,
        state: { label: 'New', revision: 0, changeSet: null },
      })
    })
  })
})
