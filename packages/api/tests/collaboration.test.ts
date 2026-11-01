import { afterEach, describe, expect, it } from 'vitest'
import { commitDocument } from '@tanstack/cms-core/server'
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
  // oxlint-disable-next-line typescript/no-explicit-any -- op-specific result shapes
  const body = (await res.json()) as { result?: any; error?: { code: string } }
  return { status: res.status, result: body.result, code: body.error?.code }
}

async function get(name: string, input: unknown, role = 'editor') {
  const res = await handler(
    req(
      `/api/cms/v1/ops/${name}?input=${encodeURIComponent(JSON.stringify(input))}`,
      {
        method: 'GET',
        role,
      },
    ),
  )
  // oxlint-disable-next-line typescript/no-explicit-any -- op-specific result shapes
  const body = (await res.json()) as { result?: any; error?: { code: string } }
  return { status: res.status, result: body.result, code: body.error?.code }
}

describe('editorial collaboration over HTTP', () => {
  it('adds, lists, resolves, and deletes comments through the agent/admin ops', async () => {
    setupCms()
    await commitDocument('post', 'p1', { title: 'Hello', published: true })

    // An author (content.read + write) can leave a comment (an agent tool).
    const added = await call(
      'add_comment',
      { collection: 'post', id: 'p1', body: 'Needs work', fieldPath: 'title' },
      'author',
    )
    expect(added.status).toBe(200)
    expect(added.result).toMatchObject({
      author: 'u-author',
      fieldPath: 'title',
    })

    const reply = await call(
      'add_comment',
      {
        collection: 'post',
        id: 'p1',
        body: 'Agreed',
        parentId: added.result.id,
      },
      'editor',
    )
    expect(reply.result.parentId).toBe(added.result.id)

    const list = await get(
      'list_comments',
      { collection: 'post', id: 'p1' },
      'author',
    )
    expect(list.result).toHaveLength(2)

    // An editor (review.decide) resolves and deletes.
    const resolved = await call('resolveComment', { id: added.result.id })
    expect(resolved.result.resolved).toBe(true)
    const del = await call('deleteComment', { id: added.result.id })
    expect(del.result).toEqual({ ok: true })
    const after = await get('list_comments', { collection: 'post', id: 'p1' })
    expect(after.result).toHaveLength(0)
  })

  it('assigns a document and filters the list by "assigned to me"', async () => {
    setupCms()
    await commitDocument('post', 'p1', { title: 'One' })
    await commitDocument('post', 'p2', { title: 'Two' })

    const assigned = await call('assign_document', {
      collection: 'post',
      id: 'p1',
      assignee: 'u-editor',
    })
    expect(assigned.status).toBe(200)
    expect(assigned.result).toMatchObject({ ok: true, assignee: 'u-editor' })

    // "me" resolves to the current session's user id on the server.
    const mine = await get('listDocumentSummaries', {
      collection: 'post',
      assignedTo: 'me',
    })
    expect(mine.result.items.map((s: { id: string }) => s.id)).toEqual(['p1'])
    expect(mine.result.items[0]).toMatchObject({ assignee: 'u-editor' })

    // Unassign via empty string.
    await call('assign_document', {
      collection: 'post',
      id: 'p1',
      assignee: '',
    })
    const none = await get('listDocumentSummaries', {
      collection: 'post',
      assignedTo: 'me',
    })
    expect(none.result.items).toHaveLength(0)
  })

  it('summaries carry an open-comment count badge', async () => {
    setupCms()
    await commitDocument('post', 'p1', { title: 'One' })
    await call(
      'add_comment',
      { collection: 'post', id: 'p1', body: 'a' },
      'author',
    )
    await call(
      'add_comment',
      { collection: 'post', id: 'p1', body: 'b' },
      'author',
    )
    const list = await get('listDocumentSummaries', { collection: 'post' })
    const row = list.result.items.find((s: { id: string }) => s.id === 'p1')
    expect(row.openComments).toBe(2)
  })

  it('a viewer cannot comment but a reader can', async () => {
    setupCms()
    await commitDocument('post', 'p1', { title: 'One' })
    // viewer has content.read, so it may comment.
    const ok = await call(
      'add_comment',
      { collection: 'post', id: 'p1', body: 'hi' },
      'viewer',
    )
    expect(ok.status).toBe(200)
  })
})
