import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '../src/config'
import type { CmsConfig, CmsNotification } from '../src/index'
import {
  addComment,
  assignDocument,
  closeStore,
  commitDocument,
  deleteComment,
  flushNotifications,
  listComments,
  resolveComment,
  systemContext,
  queryDocumentSummariesAs,
  getAs,
} from '../src/server'
import { normalizeSession } from '../src/index'
import type { CmsSessionInput } from '../src/index'

describe('editorial collaboration: comments, assignment, notifications', () => {
  const tempDirs: Array<string> = []

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-collab-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    await closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setup(options?: { notifications?: CmsConfig['notifications'] }) {
    defineCms({
      dataDir: makeTempDir(),
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        },
        // A collection only an author (by id) may read, to probe comment access.
        {
          name: 'secret',
          label: 'Secret',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
          access: {
            read: ({ session }) => session.user?.id === 'owner',
          },
        },
      ],
      blockTypes: [],
      events: { dispatch: 'manual' },
      ...(options?.notifications
        ? { notifications: options.notifications }
        : {}),
    })
  }

  function session(input: CmsSessionInput) {
    return normalizeSession(input)
  }

  const author = session({
    isAuthenticated: true,
    isAdmin: false,
    role: 'author',
    user: { id: 'ada', name: 'Ada' },
  })
  const other = session({
    isAuthenticated: true,
    isAdmin: false,
    role: 'author',
    user: { id: 'linus', name: 'Linus' },
  })
  const editor = session({
    isAuthenticated: true,
    isAdmin: false,
    role: 'editor',
    user: { id: 'edie', name: 'Edie' },
  })

  // --- Comments: CRUD, threading, resolve ---------------------------------

  it('adds, lists, threads, and resolves comments', async () => {
    setup()
    await commitDocument('post', 'p1', { title: 'Hello' })

    const root = await addComment({
      collection: 'post',
      docId: 'p1',
      body: 'Fix the intro',
      session: author,
    })
    expect(root.author).toBe('ada')
    expect(root.parentId).toBeNull()
    expect(root.resolved).toBe(false)

    const reply = await addComment({
      collection: 'post',
      docId: 'p1',
      body: 'On it',
      parentId: root.id,
      session: other,
    })
    expect(reply.parentId).toBe(root.id)

    // A reply to a reply collapses onto the thread root (one level deep).
    const nested = await addComment({
      collection: 'post',
      docId: 'p1',
      body: 'me too',
      parentId: reply.id,
      session: other,
    })
    expect(nested.parentId).toBe(root.id)

    const list = await listComments('post', 'p1', author)
    expect(list).toHaveLength(3)
    expect(list.map((c) => c.id)).toEqual([root.id, reply.id, nested.id])

    const resolved = await resolveComment(root.id, { session: author })
    expect(resolved.resolved).toBe(true)
    expect(resolved.resolvedBy).toBe('ada')
  })

  it('a field-pinned comment records its field path', async () => {
    setup()
    await commitDocument('post', 'p1', { title: 'Hello' })
    const c = await addComment({
      collection: 'post',
      docId: 'p1',
      body: 'typo',
      fieldPath: 'title',
      session: author,
    })
    expect(c.fieldPath).toBe('title')
  })

  it('rejects an empty comment', async () => {
    setup()
    await commitDocument('post', 'p1', { title: 'Hello' })
    await expect(
      addComment({
        collection: 'post',
        docId: 'p1',
        body: '   ',
        session: author,
      }),
    ).rejects.toThrow()
  })

  // --- Comments: access ----------------------------------------------------

  it('gates commenting on content.read of the document', async () => {
    setup()
    await commitDocument('secret', 's1', { title: 'Hush' })
    const owner = session({
      isAuthenticated: true,
      isAdmin: false,
      role: 'editor',
      user: { id: 'owner' },
    })
    // The author role cannot read the `secret` collection → cannot comment.
    await expect(
      addComment({
        collection: 'secret',
        docId: 's1',
        body: 'hi',
        session: author,
      }),
    ).rejects.toThrow()
    // The owner can.
    const c = await addComment({
      collection: 'secret',
      docId: 's1',
      body: 'hi',
      session: owner,
    })
    expect(c.id).toBeTruthy()
  })

  it('only the author or a reviewer may resolve or delete a comment', async () => {
    setup()
    await commitDocument('post', 'p1', { title: 'Hello' })
    const c = await addComment({
      collection: 'post',
      docId: 'p1',
      body: 'note',
      session: author,
    })
    // A different author cannot resolve or delete it.
    await expect(resolveComment(c.id, { session: other })).rejects.toThrow()
    await expect(deleteComment(c.id, { session: other })).rejects.toThrow()
    // A reviewer (editor, review.decide) can.
    const resolved = await resolveComment(c.id, { session: editor })
    expect(resolved.resolved).toBe(true)
    expect(await deleteComment(c.id, { session: editor })).toBe(true)
    expect(await listComments('post', 'p1', author)).toEqual([])
  })

  it('retains comments on soft delete and removes them on purge', async () => {
    setup()
    await commitDocument('post', 'p1', { title: 'Hello' })
    await addComment({
      collection: 'post',
      docId: 'p1',
      body: 'note',
      session: author,
    })
    const { deleteDocument } = await import('../src/server')
    // Soft delete (trash) keeps the comments so a restore brings them back.
    await deleteDocument('post', 'p1', { actor: 'edie' })
    expect(await listComments('post', 'p1', author)).toHaveLength(1)
    // Purge (hard delete) cascades the comments away with the document.
    await deleteDocument('post', 'p1', { actor: 'edie', purge: true })
    expect(await listComments('post', 'p1', author)).toEqual([])
  })

  // --- Assignment ----------------------------------------------------------

  it('assigns, unassigns, and filters "assigned to me"', async () => {
    setup()
    await commitDocument('post', 'p1', { title: 'One' })
    await commitDocument('post', 'p2', { title: 'Two' })

    const assigned = await assignDocument({
      collection: 'post',
      docId: 'p1',
      assignee: 'ada',
      session: editor,
    })
    expect(assigned._assignee).toBe('ada')
    // Persisted on the document (and revisioned via the commit path).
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
      )?._assignee,
    ).toBe('ada')

    const mine = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'post',
      assignedTo: 'ada',
    })
    expect(mine.items.map((s) => s.id)).toEqual(['p1'])
    expect(mine.items[0]?.assignee).toBe('ada')

    // Unassign with an empty string.
    const cleared = await assignDocument({
      collection: 'post',
      docId: 'p1',
      assignee: '',
      session: editor,
    })
    expect(cleared._assignee).toBeFalsy()
    const none = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'post',
      assignedTo: 'ada',
    })
    expect(none.items).toHaveLength(0)
  })

  it('a plain edit preserves the assignee', async () => {
    setup()
    await commitDocument('post', 'p1', { title: 'One' })
    await assignDocument({
      collection: 'post',
      docId: 'p1',
      assignee: 'ada',
      session: editor,
    })
    await commitDocument('post', 'p1', { title: 'One edited' })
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
      )?._assignee,
    ).toBe('ada')
  })

  // --- Notifications -------------------------------------------------------

  it('notifies on assignment via the configured notifier, without blocking', async () => {
    const seen: Array<CmsNotification> = []
    setup({
      notifications: {
        notify: (n) => {
          seen.push(n)
        },
      },
    })
    await commitDocument('post', 'p1', { title: 'One' })
    await assignDocument({
      collection: 'post',
      docId: 'p1',
      assignee: 'ada',
      session: editor,
    })
    await flushNotifications()
    expect(seen).toHaveLength(1)
    expect(seen[0]?.type).toBe('document.assigned')
    expect(seen[0]?.recipient).toBe('ada')
  })

  it('notifies when a write enters review, and a failing notifier never breaks the write', async () => {
    const seen: Array<CmsNotification> = []
    setup({
      notifications: {
        notify: (n) => {
          seen.push(n)
          throw new Error('provider down')
        },
      },
    })
    const { stageWrite } = await import('../src/server')
    const pending = await stageWrite({
      collection: 'post',
      docId: 'p1',
      type: 'create',
      doc: { title: 'Proposed' },
      actor: 'ada',
      source: 'review',
    })
    expect(pending.id).toBeTruthy() // the stage succeeded despite the notifier
    await flushNotifications()
    expect(seen).toHaveLength(1)
    expect(seen[0]?.type).toBe('review.submitted')
  })

  it('does not notify review submission for a private draft', async () => {
    const notify = vi.fn()
    setup({ notifications: { notify } })
    await commitDocument('post', 'p1', { title: 'Published', published: true })
    const { saveDraft } = await import('../src/server')
    await saveDraft('post', 'p1', { title: 'Draft edit', published: true })
    await flushNotifications()
    expect(notify).not.toHaveBeenCalled()
  })

  it('logs a default notification when no notifier is configured', async () => {
    const info = vi.fn()
    defineCms({
      dataDir: makeTempDir(),
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        },
      ],
      blockTypes: [],
      events: { dispatch: 'manual' },
      logger: { info, warn: () => {}, error: () => {} },
    })
    await commitDocument('post', 'p1', { title: 'One' })
    await assignDocument({
      collection: 'post',
      docId: 'p1',
      assignee: 'ada',
      session: editor,
    })
    await flushNotifications()
    expect(info).toHaveBeenCalled()
  })
})
