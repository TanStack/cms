import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { z } from 'zod'
import { normalizeSession } from '@tanstack/cms-core'
import {
  CmsError,
  createDbAuth,
  hashPassword,
  getStorage,
  issueSessionCookie,
  clearSessionCookie,
  verifyCredentials,
  acceptInvite,
  resolveSession,
  recordAdminAudit,
  rateLimit,
  requireStorageCapability,
  resolveUserRole,
} from '@tanstack/cms-core/server'

export function authSecret(): string {
  if (process.env.CMS_AUTH_SECRET) {
    if (process.env.CMS_AUTH_SECRET.length < 32)
      throw new Error('CMS_AUTH_SECRET must contain at least 32 characters.')
    return process.env.CMS_AUTH_SECRET
  }
  const dir = resolve(process.env.CMS_DATA_DIR ?? '.data')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, 'auth-secret')
  try {
    writeFileSync(path, randomBytes(48).toString('base64url'), {
      flag: 'wx',
      mode: 0o600,
    })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const secret = readFileSync(path, 'utf8').trim()
  if (secret.length < 32)
    throw new Error(
      'The persisted auth secret is invalid. Restore it from backup.',
    )
  return secret
}
export const dbUser = (request: Request) =>
  createDbAuth({ secret: authSecret() }).getUser({ request })
export async function scheduleSession(userId: string) {
  const user = await requireStorageCapability(
    await getStorage(),
    'authUsers',
  ).getAuthUserById(userId)
  if (!user || user.disabledAt || !user.passwordHash) return null
  const mapping = await resolveUserRole(user)
  const session = normalizeSession({
    id: user.id,
    name: user.name,
    email: user.email,
    role: mapping?.role ?? user.role,
  })
  if (mapping?.scope) session.scope = mapping.scope
  return session
}
export async function needsSetup() {
  return (
    (
      await requireStorageCapability(
        await getStorage(),
        'authUsers',
      ).listAuthUsers()
    ).length === 0
  )
}

const password = z.string().min(8).max(200)
const ownerInput = z.object({
  email: z
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  name: z.string().trim().min(1).max(100),
  password,
})
export async function setupOwner(input: unknown) {
  const data = ownerInput.parse(input)
  const hash = hashPassword(data.password)
  const storage = await getStorage()
  return storage.transaction(async (baseTx) => {
    const tx = requireStorageCapability(baseTx, 'authUsers')
    if ((await tx.listAuthUsers()).length)
      throw new CmsError('Owner setup is already complete.', 'CONFLICT')
    const now = new Date().toISOString()
    const user = {
      id: randomUUID(),
      email: data.email,
      name: data.name,
      passwordHash: hash,
      role: 'admin',
      createdAt: now,
      updatedAt: now,
    }
    await tx.putAuthUser(user)
    await tx.insertAudit({
      id: randomUUID(),
      actor: user.id,
      at: now,
      action: 'base.owner.setup',
      target: user.id,
    })
    return { id: user.id, email: user.email, name: user.name, role: user.role }
  })
}
export function safeReturnTo(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[\\\r\n]/.test(value) ||
    value.startsWith('/api/') ||
    value.startsWith('/setup') ||
    value.startsWith('/login')
  )
    return '/'
  return value
}
export function assertAuthOrigin(request: Request) {
  const expected = process.env.BASE_ORIGIN
    ? new URL(process.env.BASE_ORIGIN).origin
    : new URL(request.url).origin
  if (request.headers.get('origin') !== expected)
    throw new CmsError('A same-origin request is required.', 'FORBIDDEN')
}
function secureCookies(request: Request) {
  if (process.env.BASE_ORIGIN)
    return new URL(process.env.BASE_ORIGIN).protocol === 'https:'
  const url = new URL(request.url)
  return (
    url.protocol === 'https:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
}
export async function handleAuth(
  request: Request,
  action: string,
): Promise<Response> {
  try {
    if (request.method !== 'POST')
      return Response.json({ error: 'Method not allowed.' }, { status: 405 })
    assertAuthOrigin(request)
    await rateLimit('auth', request)
    const raw = await request.text()
    if (raw.length > 4096)
      throw new CmsError('Request is too large.', 'BAD_REQUEST')
    const data = raw ? JSON.parse(raw) : {}
    const secure = secureCookies(request)
    if (action === 'logout') {
      const session = await resolveSession(request)
      if (session.isAuthenticated)
        await recordAdminAudit({
          action: 'base.logout',
          actor: session.user!.id,
        })
      return Response.json(
        { redirect: '/login' },
        {
          headers: {
            'Set-Cookie': clearSessionCookie(undefined, { secure }),
            'Cache-Control': 'no-store',
          },
        },
      )
    }
    let user
    if (action === 'setup') user = await setupOwner(data)
    else if (action === 'login') {
      const credentials = z
        .object({ email: z.string().trim().min(1).max(254), password })
        .parse(data)
      user = await verifyCredentials(credentials.email, credentials.password)
      if (!user)
        throw new CmsError('Email or password is incorrect.', 'UNAUTHORIZED')
    } else if (action === 'invite') {
      const invite = z
        .object({ token: z.string().min(1).max(200), password })
        .parse(data)
      user = await acceptInvite(invite.token, invite.password)
      await recordAdminAudit({
        action: 'base.invite.accepted',
        actor: user.id,
        target: user.id,
      })
    } else return Response.json({ error: 'Not found.' }, { status: 404 })
    await recordAdminAudit({
      action: 'base.login',
      actor: user.id,
      target: user.id,
    })
    return Response.json(
      { redirect: safeReturnTo(data.returnTo) },
      {
        headers: {
          'Set-Cookie': issueSessionCookie(user.id, {
            secret: authSecret(),
            secure,
          }),
          'Cache-Control': 'no-store',
        },
      },
    )
  } catch (e) {
    const code = e instanceof CmsError ? e.code : ''
    const status =
      (
        {
          CONFLICT: 409,
          FORBIDDEN: 403,
          UNAUTHORIZED: 401,
          RATE_LIMITED: 429,
          BAD_REQUEST: 400,
          VALIDATION_FAILED: 400,
        } as Record<string, number>
      )[code] ??
      (e instanceof z.ZodError || e instanceof SyntaxError ? 400 : 500)
    const error =
      action === 'login' && status === 400
        ? 'Email or password is incorrect.'
        : e instanceof z.ZodError
          ? 'Check your email and use a password of 8–200 characters.'
          : status === 500
            ? 'Unable to sign in. Please try again.'
            : e instanceof Error
              ? e.message
              : 'Request failed.'
    return Response.json(
      { error },
      { status, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

/** CMS public-site operations are public by design; Base protects the whole API. */
export async function guardApiRequest(
  request: Request,
): Promise<Response | undefined> {
  const path = new URL(request.url).pathname
  if (
    !path.startsWith('/api/') ||
    path.startsWith('/api/base-auth/') ||
    path === '/api/cms/v1/health' ||
    path === '/api/mcp'
  )
    return undefined
  const session = await resolveSession(request)
  if (!session.isAuthenticated)
    return Response.json(
      { error: 'Sign in to access your shop.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    )
  return undefined
}
