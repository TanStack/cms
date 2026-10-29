import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addComment, commitDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { invokeOp } from '../src/index'
import { cleanup, req, setupCms } from './helpers'

const handler = createCmsApiHandler()

async function call(name: string, input: unknown, role?: string) {
  const response = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      ...(role ? { role } : {}),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  return { status: response.status, body: await response.json() }
}

beforeEach(async () => {
  setupCms()
  await commitDocument('post', 'draft', { title: 'Draft', published: false })
})
afterEach(cleanup)

describe('comment operations', () => {
  it('lists, resolves, and deletes comments with author/reviewer checks', async () => {
    const comment = await addComment({
      collection: 'post',
      docId: 'draft',
      body: 'Tighten the intro',
      author: 'u-editor',
    })

    const listed = await call(
      'listComments',
      { collection: 'post', id: 'draft' },
      'viewer',
    )
    expect(listed.status).toBe(200)
    expect(listed.body.result.map((c: { body: string }) => c.body)).toEqual([
      'Tighten the intro',
    ])

    expect(
      (await call('resolveComment', { id: comment.id }, 'viewer')).status,
    ).toBe(403)
    const resolved = await call('resolveComment', { id: comment.id }, 'editor')
    expect(resolved.body.result).toMatchObject({
      resolved: true,
      resolvedBy: 'u-editor',
    })
    const reopened = await call(
      'resolveComment',
      { id: comment.id, resolved: false },
      'admin',
    )
    expect(reopened.body.result).toMatchObject({
      resolved: false,
      resolvedBy: null,
    })

    expect(
      (await call('deleteComment', { id: comment.id }, 'editor')).body.result,
    ).toEqual({ ok: true })
    expect(
      (
        await call(
          'listComments',
          { collection: 'post', id: 'draft' },
          'editor',
        )
      ).body.result,
    ).toEqual([])
  })
})

describe('preview token operations', () => {
  it('mints a single-document token, serves the draft, and revokes it', async () => {
    expect(
      (
        await call(
          'createPreviewToken',
          { collection: 'post', id: 'draft' },
          'viewer',
        )
      ).status,
    ).toBe(403)
    expect(
      (
        await call(
          'createPreviewToken',
          { collection: 'post', id: 'missing' },
          'editor',
        )
      ).status,
    ).toBe(404)

    const minted = await call(
      'createPreviewToken',
      { collection: 'post', id: 'draft', ttlHours: 2 },
      'editor',
    )
    expect(minted.status).toBe(200)
    const { token, record } = minted.body.result as {
      token: string
      record: { id: string; createdBy: string }
    }
    expect(record.createdBy).toBe('editor')

    const preview = await call('getPreviewDocument', {
      collection: 'post',
      id: 'draft',
      token,
    })
    expect(preview.status).toBe(200)
    expect(preview.body.result.doc.title).toBe('Draft')

    expect(
      (
        await call('getPreviewDocument', {
          collection: 'post',
          id: 'other',
          token,
        })
      ).status,
    ).toBe(404)

    expect(
      (await call('revokePreviewToken', { id: record.id }, 'editor')).body
        .result,
    ).toEqual({ ok: true })
    expect(
      (
        await call('getPreviewDocument', {
          collection: 'post',
          id: 'draft',
          token,
        })
      ).status,
    ).toBe(404)
  })
})

describe('DB auth user operations', () => {
  it('creates, invites, lists, and disables users (admin only)', async () => {
    expect(
      (
        await call(
          'createDbUser',
          { email: 'x@example.com', role: 'editor' },
          'editor',
        )
      ).status,
    ).toBe(403)

    const created = await call(
      'createDbUser',
      { email: 'Ada@Example.com', role: 'editor', password: 'hunter22!' },
      'admin',
    )
    expect(created.status).toBe(200)
    expect(created.body.result.inviteToken).toBeUndefined()
    const invited = await call(
      'createDbUser',
      { email: 'grace@example.com', name: 'Grace', role: 'viewer' },
      'admin',
    )
    expect(invited.body.result.inviteToken).toEqual(expect.any(String))
    expect(
      (
        await call(
          'createDbUser',
          { email: 'ada@example.com', role: 'editor' },
          'admin',
        )
      ).status,
    ).toBe(409)

    const listed = await call('listDbUsers', {}, 'admin')
    expect(
      listed.body.result.map((u: { email: string }) => u.email).sort(),
    ).toEqual(['ada@example.com', 'grace@example.com'])
    expect(JSON.stringify(listed.body)).not.toContain('passwordHash')

    const id = created.body.result.user.id as string
    expect(
      (await call('setDbUserDisabled', { id, disabled: true }, 'admin')).body
        .result,
    ).toEqual({ ok: true })
    expect(
      (await call('setDbUserDisabled', { id, disabled: false }, 'admin')).body
        .result,
    ).toEqual({ ok: true })
    expect(
      (await call('setDbUserDisabled', { id: 'nope', disabled: true }, 'admin'))
        .body.result,
    ).toEqual({ ok: false })
  })
})

describe('public lookups', () => {
  it('resolves redirects through the op table and invokeOp', async () => {
    expect(
      (await call('resolveRedirect', { path: '/old' })).body.result,
    ).toBeNull()
    expect(await invokeOp('resolveRedirect', { path: '/old' })).toBeNull()
  })
})
