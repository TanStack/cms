import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import type { CmsAuthConfig } from '../src/index'
import {
  closeStore,
  listUserRoleMappings,
  removeUserRole,
  resolveSession,
  resolveUserRole,
  setUserRole,
} from '../src/server'

const tempDirs: Array<string> = []

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-roles-'))
  tempDirs.push(dir)
  return dir
}

function setup(auth?: CmsAuthConfig) {
  defineCms({
    dataDir: makeTempDir(),
    collections: {
      post: { name: 'post', label: 'Posts', titleField: 'title', fields: [] },
      page: { name: 'page', label: 'Pages', titleField: 'title', fields: [] },
    },
    blockTypes: [],
    ...(auth ? { auth } : {}),
  })
}

afterEach(async () => {
  await closeStore()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('user -> role mapping', () => {
  beforeEach(() => setup())

  it('resolves a mapping by user id', async () => {
    await setUserRole({ userId: 'u1', role: 'editor' })
    const resolved = await resolveUserRole({ id: 'u1' })
    expect(resolved?.role).toBe('editor')
    expect(resolved?.scope).toBeUndefined()
  })

  it('resolves a mapping by email (case-insensitive) when no id matches', async () => {
    await setUserRole({ email: 'Jane@Example.com', role: 'author' })
    expect(
      (await resolveUserRole({ id: 'x', email: 'jane@example.com' }))?.role,
    ).toBe('author')
    expect(
      await resolveUserRole({ id: 'x', email: 'other@example.com' }),
    ).toBeNull()
  })

  it('prefers the id mapping over the email mapping', async () => {
    await setUserRole({ userId: 'u1', role: 'admin' })
    await setUserRole({ email: 'u1@example.com', role: 'viewer' })
    expect(
      (await resolveUserRole({ id: 'u1', email: 'u1@example.com' }))?.role,
    ).toBe('admin')
  })

  it('carries collection scope', async () => {
    await setUserRole({ userId: 'u1', role: 'editor', collections: ['post'] })
    const resolved = await resolveUserRole({ id: 'u1' })
    expect(resolved?.scope?.collections).toEqual(['post'])
  })

  it('rejects unknown roles and collections', async () => {
    await expect(setUserRole({ userId: 'u1', role: 'wizard' })).rejects.toThrow(
      /Unknown role/,
    )
    await expect(
      setUserRole({ userId: 'u1', role: 'editor', collections: ['nope'] }),
    ).rejects.toThrow(/Unknown collection/)
  })

  it('requires an identifier', async () => {
    await expect(setUserRole({ role: 'editor' })).rejects.toThrow(
      /user id or email/,
    )
  })

  it('upserts in place and lists/removes', async () => {
    const first = await setUserRole({ userId: 'u1', role: 'viewer' })
    const second = await setUserRole({ userId: 'u1', role: 'admin' })
    expect(second.id).toBe(first.id)
    expect(await listUserRoleMappings()).toHaveLength(1)
    expect((await resolveUserRole({ id: 'u1' }))?.role).toBe('admin')
    expect(await removeUserRole(first.id)).toBe(true)
    expect(await removeUserRole('missing')).toBe(false)
    expect(await resolveUserRole({ id: 'u1' })).toBeNull()
  })
})

describe('role mapping resolution through the session', () => {
  function authReturning(user: { id: string; email?: string; role?: string }) {
    const auth: CmsAuthConfig = {
      roleMapping: 'fallback',
      getUser: () => user,
    }
    return auth
  }

  it('fills a missing role from the mapping (fallback mode)', async () => {
    setup(authReturning({ id: 'u1', email: 'u1@example.com' }))
    await setUserRole({ userId: 'u1', role: 'editor' })
    const session = await resolveSession(new Request('http://localhost/'))
    expect(session.role).toBe('editor')
    expect(session.permissions).toContain('content.publish')
  })

  it('fallback mode keeps a role the provider already set', async () => {
    setup(authReturning({ id: 'u1', role: 'viewer' }))
    await setUserRole({ userId: 'u1', role: 'admin' })
    const session = await resolveSession(new Request('http://localhost/'))
    expect(session.role).toBe('viewer')
  })

  it('override mode replaces the provider role with the mapping', async () => {
    defineCms({
      dataDir: makeTempDir(),
      collections: {
        post: { name: 'post', label: 'Posts', titleField: 'title', fields: [] },
      },
      blockTypes: [],
      auth: {
        roleMapping: 'override',
        getUser: () => ({ id: 'u1', role: 'viewer' }),
      },
    })
    await setUserRole({ userId: 'u1', role: 'admin' })
    const session = await resolveSession(new Request('http://localhost/'))
    expect(session.role).toBe('admin')
    expect(session.isAdmin).toBe(true)
  })

  it('override mode removes provider admin privileges when demoting a user', async () => {
    setup({
      roleMapping: 'override',
      getUser: () => ({ id: 'u1', role: 'admin', isAdmin: true }),
    })
    await setUserRole({ userId: 'u1', role: 'viewer', collections: ['post'] })
    const session = await resolveSession(new Request('http://localhost/'))
    expect(session.role).toBe('viewer')
    expect(session.isAdmin).toBe(false)
    expect(session.user?.isAdmin).toBe(false)
    expect(session.user?.role).toBe('viewer')
    expect(session.permissions).toEqual(['content.read'])
    expect(session.scope?.collections).toEqual(['post'])
  })
  it('does not consult the mapping when roleMapping is off', async () => {
    setup({ getUser: () => ({ id: 'u1' }) })
    await setUserRole({ userId: 'u1', role: 'admin' })
    const session = await resolveSession(new Request('http://localhost/'))
    expect(session.role).toBeNull()
  })

  it('scopes the session to the mapping collections', async () => {
    setup(authReturning({ id: 'u1' }))
    await setUserRole({ userId: 'u1', role: 'editor', collections: ['post'] })
    const session = await resolveSession(new Request('http://localhost/'))
    expect(session.scope?.collections).toEqual(['post'])
  })
})
