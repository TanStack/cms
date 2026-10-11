import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  acceptInvite,
  closeStore,
  createDbAuth,
  createDbUser,
  hashPassword,
  issueSessionCookie,
  listDbUsers,
  resolveSession,
  setDbUserDisabled,
  verifyCredentials,
  verifyPassword,
} from '../src/server'

const tempDirs: Array<string> = []
const SECRET = 'test-secret-value'

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-dbauth-'))
  tempDirs.push(dir)
  return dir
}

function setup() {
  defineCms({
    dataDir: makeTempDir(),
    collections: {
      post: { name: 'post', label: 'Posts', titleField: 'title', fields: [] },
    },
    blockTypes: [],
    auth: createDbAuth({ secret: SECRET }),
  })
}

afterEach(async () => {
  await closeStore()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('password hashing', () => {
  it('hashes and verifies with scrypt, rejecting wrong passwords', () => {
    const hash = hashPassword('correct horse battery')
    expect(hash.startsWith('scrypt$')).toBe(true)
    expect(hash).not.toContain('correct horse battery')
    expect(verifyPassword('correct horse battery', hash)).toBe(true)
    expect(verifyPassword('wrong', hash)).toBe(false)
    expect(verifyPassword('x', 'not-a-hash')).toBe(false)
  })

  it('rejects short passwords', () => {
    expect(() => hashPassword('short')).toThrow(/at least 8/)
  })
})

describe('createDbAuth user management', () => {
  beforeEach(() => setup())

  it('creates a user with a password and signs them in', async () => {
    const { user, inviteToken } = await createDbUser({
      email: 'owner@example.com',
      name: 'Owner',
      role: 'admin',
      password: 'super-secret-pw',
    })
    expect(inviteToken).toBeUndefined()
    expect(user.pending).toBe(false)
    const signedIn = await verifyCredentials(
      'owner@example.com',
      'super-secret-pw',
    )
    expect(signedIn?.role).toBe('admin')
    expect(await verifyCredentials('owner@example.com', 'nope')).toBeNull()
  })

  it('normalizes email, forbids duplicates and unknown roles', async () => {
    await createDbUser({
      email: 'Dup@Example.com',
      role: 'author',
      password: 'pw12345678',
    })
    await expect(
      createDbUser({
        email: 'dup@example.com',
        role: 'author',
        password: 'pw12345678',
      }),
    ).rejects.toThrow(/already exists/)
    await expect(
      createDbUser({ email: 'x@example.com', role: 'wizard' }),
    ).rejects.toThrow(/Unknown role/)
  })

  it('invites a user, who sets a password via the token', async () => {
    const { user, inviteToken } = await createDbUser({
      email: 'invitee@example.com',
      role: 'editor',
    })
    expect(user.pending).toBe(true)
    expect(inviteToken).toBeTruthy()
    // Cannot sign in until the invite is accepted.
    expect(
      await verifyCredentials('invitee@example.com', 'anything12'),
    ).toBeNull()
    const activated = await acceptInvite(inviteToken!, 'brand-new-pw')
    expect(activated.pending).toBe(false)
    expect(
      (await verifyCredentials('invitee@example.com', 'brand-new-pw'))?.role,
    ).toBe('editor')
    // The token is single-use.
    await expect(acceptInvite(inviteToken!, 'other-pw-1')).rejects.toThrow(
      /Invalid or expired/,
    )
  })

  it('rejects a disabled user even with the right password', async () => {
    const { user } = await createDbUser({
      email: 'blocked@example.com',
      role: 'author',
      password: 'pw12345678',
    })
    expect(
      await verifyCredentials('blocked@example.com', 'pw12345678'),
    ).toBeTruthy()
    expect(await setDbUserDisabled(user.id, true)).toBe(true)
    expect(
      await verifyCredentials('blocked@example.com', 'pw12345678'),
    ).toBeNull()
    const listed = await listDbUsers()
    expect(listed.find((u) => u.id === user.id)?.disabled).toBe(true)
    // Re-enable.
    await setDbUserDisabled(user.id, false)
    expect(
      await verifyCredentials('blocked@example.com', 'pw12345678'),
    ).toBeTruthy()
  })
})

describe('createDbAuth session cookie', () => {
  beforeEach(() => setup())

  it('resolves a session from a signed cookie and rejects tampering', async () => {
    const { user } = await createDbUser({
      email: 'owner@example.com',
      role: 'admin',
      password: 'super-secret-pw',
    })
    const cookie = issueSessionCookie(user.id, { secret: SECRET })
    const value = cookie.split(';')[0] // `cms_session=...`
    const good = await resolveSession(
      new Request('http://localhost/', { headers: { cookie: value } }),
    )
    expect(good.user?.id).toBe(user.id)
    expect(good.role).toBe('admin')

    const tampered = value.slice(0, -2) + 'xy'
    const bad = await resolveSession(
      new Request('http://localhost/', { headers: { cookie: tampered } }),
    )
    expect(bad.isAuthenticated).toBe(false)

    // No cookie -> unauthenticated.
    const none = await resolveSession(new Request('http://localhost/'))
    expect(none.isAuthenticated).toBe(false)
  })

  it('rejects signed cookies with non-finite expiration values', async () => {
    const { user } = await createDbUser({
      email: 'expiry@example.com',
      role: 'admin',
      password: 'expiry-password',
    })
    for (const maxAgeMs of [NaN, Infinity, -1]) {
      const cookie = issueSessionCookie(user.id, {
        secret: SECRET,
        maxAgeMs,
      }).split(';')[0]
      expect(
        (
          await resolveSession(
            new Request('http://localhost/', { headers: { cookie } }),
          )
        ).isAuthenticated,
      ).toBe(false)
    }
  })
  it('requires a secret when session cookies are enabled', () => {
    delete process.env.CMS_AUTH_SECRET
    expect(() => createDbAuth({})).toThrow(/secret/)
    expect(() => createDbAuth({ session: false })).not.toThrow()
  })
})

describe('DB auth session and invite hardening', () => {
  beforeEach(() => setup())

  it('keeps secure cookie defaults and supports explicit local HTTP cookies', async () => {
    const { user } = await createDbUser({
      email: 'local@example.com',
      role: 'admin',
      password: 'local-password',
    })
    expect(issueSessionCookie(user.id, { secret: SECRET })).toContain(
      '; Secure;',
    )
    const local = issueSessionCookie(user.id, { secret: SECRET, secure: false })
    expect(local).not.toContain('; Secure;')
    expect(local).toContain('HttpOnly; SameSite=Lax;')
  })

  it('consumes an invitation exactly once under concurrent acceptance', async () => {
    const { inviteToken } = await createDbUser({
      email: 'once@example.com',
      role: 'editor',
    })
    const results = await Promise.allSettled([
      acceptInvite(inviteToken!, 'first-password'),
      acceptInvite(inviteToken!, 'second-password'),
    ])
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1)
    expect(
      await verifyCredentials('once@example.com', 'first-password'),
    ).not.toBeNull()
    expect(
      await verifyCredentials('once@example.com', 'second-password'),
    ).toBeNull()
  })

  it('does not activate a disabled invitation', async () => {
    const { user, inviteToken } = await createDbUser({
      email: 'disabled@example.com',
      role: 'editor',
    })
    await setDbUserDisabled(user.id, true)
    await expect(
      acceptInvite(inviteToken!, 'disabled-password'),
    ).rejects.toThrow('Invalid or expired')
  })
})
