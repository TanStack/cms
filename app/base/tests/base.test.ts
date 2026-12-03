import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineCms, normalizeSession } from '@tanstack/cms-core'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
import {
  accessContext,
  approve,
  closeStore,
  createApiKey,
  createDbUser,
  getStorage,
  issueSessionCookie,
  listAudit,
  reject,
  requireStorageCapability,
  resolveSession,
  setDbUserDisabled,
  setUserRole,
  systemContext,
  listAs,
  getAs,
} from '@tanstack/cms-core/server'
import type { CmsOpContext, Field } from '@tanstack/cms-core'
import { invokeAnyOp } from '@tanstack/cms-api'
import { collections } from '../src/model'
import { definition as cmsDefinition } from '../src/cms.definition'
import { collectionRuntimes } from '../src/collection-runtime'
import { seed, DEMO_END_DATE } from '../src/seed'
import { baseOps } from '../src/operations'
import { calculateTrends, trendsInput } from '../src/trends'
import {
  authSecret,
  dbUser,
  handleAuth,
  safeReturnTo,
  guardApiRequest,
  setupOwner,
  needsSetup,
} from '../src/auth.server'
import {
  completeOnboarding,
  onboardingTurn,
  previewTrends,
  submitReport,
  readReport,
} from '../src/operations.server'

let dir: string
const context = (role = 'admin'): CmsOpContext => {
  const session = normalizeSession({ id: role, role, name: role })
  return {
    actor: 'human',
    session,
    access: accessContext({ session, mode: 'edit' }),
  }
}
const owner = {
  email: 'owner@example.com',
  name: 'Owner',
  password: 'owner-password-123',
}
function request(
  action: string,
  data: unknown = {},
  headers: Record<string, string> = {},
) {
  return new Request(`http://localhost:3000/api/base-auth/${action}`, {
    method: 'POST',
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(data),
  })
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tanstack-base-test-'))
  process.env.CMS_DATA_DIR = dir
  delete process.env.CMS_AUTH_SECRET
  delete process.env.BASE_ORIGIN
  defineCms(cmsDefinition, {
    collections: collectionRuntimes,
    blockTypes: [],
    seed,
    ops: baseOps,
    interfaces: {
      collection: 'interfaces',
      runtime: quickjsInterfaceRuntime(),
    },
    dataDir: dir,
    auth: {
      getUser: ({ request }) => dbUser(request),
      roleMapping: 'override',
    },
    events: { dispatch: 'manual' },
  })
})
afterEach(async () => {
  await closeStore()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.CMS_DATA_DIR
  delete process.env.BASE_ORIGIN
  delete process.env.CMS_AUTH_SECRET
})

describe('owner and sessions', () => {
  it('claims exactly one owner under concurrent setup and closes setup permanently', async () => {
    expect(await needsSetup()).toBe(true)
    const results = await Promise.allSettled([
      setupOwner(owner),
      setupOwner({ ...owner, email: 'second@example.com' }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const users = await requireStorageCapability(
      await getStorage(),
      'authUsers',
    ).listAuthUsers()
    expect(users).toHaveLength(1)
    expect(users[0].passwordHash).not.toContain(owner.password)
    await setDbUserDisabled(users[0].id, true)
    expect(await needsSetup()).toBe(false)
    await expect(setupOwner(owner)).rejects.toThrow('already complete')
  })
  it('persists a random secret and accepts an explicit long secret', () => {
    const secret = authSecret()
    expect(secret.length).toBeGreaterThanOrEqual(32)
    expect(authSecret()).toBe(secret)
    expect(readFileSync(join(dir, 'auth-secret'), 'utf8')).toBe(secret)
    process.env.CMS_AUTH_SECRET = 'x'.repeat(48)
    expect(authSecret()).toBe('x'.repeat(48))
    process.env.CMS_AUTH_SECRET = 'short'
    expect(authSecret).toThrow('32 characters')
  })
  it('signs in, rejects bad credentials and tampering, and disables active sessions', async () => {
    const setup = await handleAuth(request('setup', owner), 'setup')
    expect(setup.status).toBe(200)
    const cookie = setup.headers.get('set-cookie')!.split(';')[0]
    expect(setup.headers.get('set-cookie')).not.toContain('; Secure;')
    const session = await resolveSession(
      new Request('http://localhost/', { headers: { cookie } }),
    )
    expect(session.role).toBe('admin')
    expect(
      (
        await handleAuth(
          request('login', { ...owner, password: 'incorrect-password' }),
          'login',
        )
      ).status,
    ).toBe(401)
    expect(
      (
        await resolveSession(
          new Request('http://localhost/', {
            headers: { cookie: `${cookie}bad` },
          }),
        )
      ).isAuthenticated,
    ).toBe(false)
    const logout = await handleAuth(request('logout', {}, { cookie }), 'logout')
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0')
    await setDbUserDisabled(session.user!.id, true)
    expect(
      (
        await resolveSession(
          new Request('http://localhost/', { headers: { cookie } }),
        )
      ).isAuthenticated,
    ).toBe(false)
  })
  it('rejects expired sessions and reads role changes from the DB', async () => {
    const user = await setupOwner(owner)
    const expired = issueSessionCookie(user.id, {
      secret: authSecret(),
      maxAgeMs: -1,
    }).split(';')[0]
    expect(
      (
        await resolveSession(
          new Request('http://localhost/', { headers: { cookie: expired } }),
        )
      ).isAuthenticated,
    ).toBe(false)
    const cookie = issueSessionCookie(user.id, { secret: authSecret() }).split(
      ';',
    )[0]
    await setUserRole({ userId: user.id, role: 'viewer' })
    expect(
      (
        await resolveSession(
          new Request('http://localhost/', { headers: { cookie } }),
        )
      ).role,
    ).toBe('viewer')
  })
  it('accepts invitations once, without public signup', async () => {
    await setupOwner(owner)
    const { inviteToken } = await createDbUser({
      email: 'editor@example.com',
      role: 'editor',
    })
    const result = await handleAuth(
      request('invite', { token: inviteToken, password: 'invited-password' }),
      'invite',
    )
    expect(result.status).toBe(200)
    const session = await resolveSession(
      new Request('http://localhost/', {
        headers: { cookie: result.headers.get('set-cookie')!.split(';')[0] },
      }),
    )
    expect(session.role).toBe('editor')
    expect(
      (
        await handleAuth(
          request('invite', {
            token: inviteToken,
            password: 'invited-password',
          }),
          'invite',
        )
      ).status,
    ).toBe(401)
    expect((await handleAuth(request('signup', owner), 'signup')).status).toBe(
      404,
    )
  })
  it('requires same-origin auth requests and rate-limits attempts', async () => {
    expect(
      (
        await handleAuth(
          request('setup', owner, { origin: 'https://other.example' }),
          'setup',
        )
      ).status,
    ).toBe(403)
    expect(
      (
        await handleAuth(
          new Request('http://localhost:3000/api/base-auth/setup', {
            method: 'POST',
            body: '{}',
          }),
          'setup',
        )
      ).status,
    ).toBe(403)
    for (let n = 0; n < 20; n++)
      await handleAuth(
        request('login', { ...owner, password: 'wrong-password' }),
        'login',
      )
    expect((await handleAuth(request('login', owner), 'login')).status).toBe(
      429,
    )
  })
  it('sets secure cookies behind the configured HTTPS origin', async () => {
    process.env.BASE_ORIGIN = 'https://base.example'
    const res = await handleAuth(
      request('setup', owner, { origin: 'https://base.example' }),
      'setup',
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toContain('; Secure;')
  })
  it('recovers an existing owner offline and invalidates old cookies', async () => {
    const user = await setupOwner(owner)
    const oldSecret = authSecret()
    const cookie = issueSessionCookie(user.id, { secret: oldSecret }).split(
      ';',
    )[0]
    await setDbUserDisabled(user.id, true)
    await setUserRole({ userId: user.id, role: 'viewer' })
    await closeStore()
    execFileSync(process.execPath, ['scripts/recover-owner.mjs', owner.email], {
      input: 'recovered-password',
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    expect(authSecret()).not.toBe(oldSecret)
    expect(
      (
        await resolveSession(
          new Request('http://localhost/', { headers: { cookie } }),
        )
      ).isAuthenticated,
    ).toBe(false)
    const response = await handleAuth(
      request('login', { email: owner.email, password: 'recovered-password' }),
      'login',
    )
    expect(response.status).toBe(200)
    expect(
      (
        await resolveSession(
          new Request('http://localhost/', {
            headers: {
              cookie: response.headers.get('set-cookie')!.split(';')[0],
            },
          }),
        )
      ).role,
    ).toBe('admin')
  })
  it('limits redirects to internal pages', () => {
    for (const value of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/login',
      '/api/cms',
      '/\r\n',
    ])
      expect(safeReturnTo(value)).toBe('/')
    expect(safeReturnTo('/c/inventory')).toBe('/c/inventory')
  })
})

describe('coffee shop and reports', () => {
  it('seeds once and computes the known anomaly and pairings', async () => {
    const report = await previewTrends({ endDate: DEMO_END_DATE }, context())
    expect(
      report.result.products.find((p) => p.id === 'oat-latte'),
    ).toMatchObject({
      baselineDaily: 100,
      recentDaily: 140,
      changePercent: 40,
      status: 'increase',
    })
    expect(report.result.lowStock).toHaveLength(1)
    expect(report.result.pairings).toContainEqual({
      drink: 'Oat-milk latte',
      pastry: 'Croissant',
      receipts: 7,
    })
    expect(report.result.revenueCents).toBe(777000)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'reports',
          populate: false,
        })
      ).total,
    ).toBe(0)
    await completeOnboarding(
      { name: 'New shop', pairingsEnabled: false },
      context(),
    )
    await closeStore()
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'shop',
            id: 'settings',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.name,
    ).toBe('New shop')
  })
  it('accepts preferences idempotently, leaving schemas unchanged', async () => {
    const ctx = context()
    const first = await onboardingTurn(
      { step: 'preview', message: 'add a field' },
      ctx,
    )
    expect(first.reply).toContain('Admins can add collections and fields')
    await completeOnboarding({ name: 'My shop', pairingsEnabled: true }, ctx)
    await completeOnboarding({ name: 'My shop', pairingsEnabled: true }, ctx)
    expect(
      (
        await listAs(systemContext('test'), {
          collection: 'shop',
          populate: false,
        })
      ).total,
    ).toBe(1)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'shop',
            id: 'settings',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.onboardingComplete,
    ).toBe(true)
    await expect(
      completeOnboarding(
        { name: 'Denied', pairingsEnabled: true },
        context('viewer'),
      ),
    ).rejects.toThrow()
  })
  it('stages, rejects, approves and versions the same report', async () => {
    const ctx = context()
    const first = await submitReport({ endDate: DEMO_END_DATE }, ctx)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'reports',
          id: first.reportId,
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    await reject(first.pendingId, { rejecter: 'Owner' })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'reports',
          id: first.reportId,
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    const second = await submitReport({ endDate: DEMO_END_DATE }, ctx)
    await approve(second.pendingId, { approver: 'Owner', publish: true })
    expect(
      (await readReport(second.reportId, ctx)).result.products.find(
        (p) => p.id === 'oat-latte',
      )?.changePercent,
    ).toBe(40)
    const third = await submitReport({ endDate: DEMO_END_DATE }, ctx)
    await approve(third.pendingId, { approver: 'Owner', publish: true })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'reports',
            id: third.reportId,
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?._revision,
    ).toBe(2)
  })
  it('denies scoped report reads and operations without credentials', async () => {
    const scoped = context('viewer')
    scoped.session.scope = { collections: ['reports', 'products'] }
    await expect(
      previewTrends({ endDate: DEMO_END_DATE }, scoped),
    ).rejects.toThrow()
    expect(
      await invokeAnyOp(
        'list',
        { collection: 'reports', populate: false },
        {
          access: accessContext({ session: scoped.session, mode: 'edit' }),
        },
      ),
    ).toMatchObject({ items: [] })
    await expect(invokeAnyOp('baseTrends', {})).rejects.toThrow()
    // Public CMS data endpoints must not expose the seeded shop.
    expect(
      (
        await guardApiRequest(
          new Request('http://localhost/api/cms/v1/ops/list'),
        )
      )?.status,
    ).toBe(401)
  })
  it('protects public-site query operations from scoped snapshot leaks', async () => {
    const staged = await submitReport({ endDate: DEMO_END_DATE }, context())
    await approve(staged.pendingId, { publish: true })
    const scoped = context('viewer')
    scoped.session.scope = { collections: ['reports'] }
    await expect(
      invokeAnyOp(
        'list',
        { collection: 'reports' },
        {
          access: accessContext({ session: scoped.session, mode: 'edit' }),
        },
      ),
    ).rejects.toThrow()
    await expect(
      invokeAnyOp(
        'get',
        { collection: 'reports', id: staged.reportId },
        {
          access: accessContext({ session: scoped.session, mode: 'edit' }),
        },
      ),
    ).rejects.toThrow()
  })
  it('rejects hidden fields and rechecks snapshot source permissions', async () => {
    const ctx = context()
    const staged = await submitReport({ endDate: DEMO_END_DATE }, ctx)
    await approve(staged.pendingId, { approver: 'Owner', publish: true })
    const nameField = collections
      .find((c) => c.name === 'products')!
      .fields.find((f) => f.name === 'name')! as Field
    nameField.access = { read: ['admin'] }
    try {
      await expect(
        previewTrends({ endDate: DEMO_END_DATE }, context('viewer')),
      ).rejects.toThrow('not readable')
      await expect(
        readReport(staged.reportId, context('viewer')),
      ).rejects.toThrow('not readable')
    } finally {
      delete nameField.access
    }
  })
  it('exposes report tools through scoped API keys with review-only writes', async () => {
    const { key } = await createApiKey(
      { name: 'Report client', role: 'editor' },
      { session: context().session },
    )
    const request = new Request('http://localhost/', {
      headers: { authorization: `Bearer ${key}` },
    })
    const report = (await invokeAnyOp('baseTrends', {}, { request })) as {
      result: { receipts: number }
    }
    expect(report.result.receipts).toBe(14)
    const pending = (await invokeAnyOp(
      'baseSubmitReport',
      {},
      { request },
    )) as { reportId: string; staged: boolean }
    expect(pending.staged).toBe(true)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'reports',
          id: pending.reportId,
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })
  it('audits human CRUD and access changes without including credentials', async () => {
    const admin = {
      access: accessContext({ session: context().session, mode: 'edit' }),
    }
    await invokeAnyOp(
      'save',
      {
        collection: 'suppliers',
        id: 'audit-test',
        doc: {
          name: 'Audit test',
          email: 'audit@example.com',
          published: true,
        },
        create: true,
      },
      admin,
    )
    const user = (await invokeAnyOp(
      'createDbUser',
      {
        email: 'audit-user@example.com',
        name: 'Audit user',
        role: 'editor',
        password: 'private-password',
      },
      admin,
    )) as { user: { id: string } }
    await invokeAnyOp(
      'setUserRole',
      { userId: user.user.id, role: 'viewer' },
      admin,
    )
    const audit = await listAudit({ limit: 30 })
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'base.document.create',
          actor: 'admin',
          target: 'suppliers/audit-test',
        }),
        expect.objectContaining({ action: 'auth.role.set' }),
        expect.objectContaining({ action: 'auth.user.created' }),
      ]),
    )
    expect(JSON.stringify(audit)).not.toContain('private-password')
  })
  it('handles empty history, zero baselines, and invalid dates', () => {
    const data = {
      products: [{ id: 'drink', name: 'Drink', category: 'drink' as const }],
      sales: [],
      inventory: [],
      pairingsEnabled: false,
    }
    expect(calculateTrends(data).products[0].status).toBe(
      'insufficient-history',
    )
    expect(
      calculateTrends({
        ...data,
        sales: [
          { soldAt: '2026-09-06T00:00:00.000Z', items: [] },
          {
            soldAt: '2026-10-10T00:00:00.000Z',
            items: [{ product: 'drink', quantity: 1, unitPriceCents: 500 }],
          },
        ],
      }).products[0],
    ).toMatchObject({ status: 'zero-baseline', changePercent: null })
    expect(trendsInput.safeParse({ endDate: '2026-02-30' }).success).toBe(false)
  })
})
