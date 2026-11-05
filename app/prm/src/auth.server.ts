import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  CmsError,
  acceptInvite,
  clearSessionCookie,
  createDbAuth,
  createDbUser,
  getStorage,
  hashPassword,
  issueSessionCookie,
  listDbUsers,
  rateLimit,
  recordAdminAudit,
  requireStorageCapability,
  resolveSession,
  setDbUserDisabled,
  verifyCredentials,
} from '@tanstack/cms-core/server'
import type { CmsSessionInput, CmsUser } from '@tanstack/cms-core'
import { ensurePrmInstanceInitialized, getAuthSecret } from './instance.server'

export async function dbUser(
  request: Request,
): Promise<CmsSessionInput | CmsUser | null> {
  ensurePrmInstanceInitialized()
  return createDbAuth({ secret: getAuthSecret() }).getUser({ request })
}

export async function hasAnyUsers(): Promise<boolean> {
  ensurePrmInstanceInitialized()
  const storage = requireStorageCapability(await getStorage(), 'authUsers')
  const users = await storage.listAuthUsers()
  return users.length > 0
}

const passwordSchema = z.string().min(8).max(200)
const setupOwnerSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((s) => s.trim().toLowerCase()),
  name: z.string().trim().min(1).max(100),
  password: passwordSchema,
  instanceName: z.string().trim().max(120).optional(),
})

export async function setupOwner(input: unknown) {
  ensurePrmInstanceInitialized()
  const data = setupOwnerSchema.parse(input)
  const hash = hashPassword(data.password)
  const storage = await getStorage()
  return storage.transaction(async (baseTx) => {
    const tx = requireStorageCapability(baseTx, 'authUsers')
    if ((await tx.listAuthUsers()).length > 0) {
      throw new CmsError('Owner setup is already complete.', 'CONFLICT')
    }
    const now = new Date().toISOString()
    const user = {
      id: randomUUID(),
      email: data.email,
      name: data.name,
      passwordHash: hash,
      role: 'owner',
      createdAt: now,
      updatedAt: now,
    }
    await tx.putAuthUser(user)
    await tx.insertAudit({
      id: randomUUID(),
      actor: user.id,
      at: now,
      action: 'prm.owner.setup',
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
    value.startsWith('/login') ||
    value.startsWith('/invite')
  ) {
    return '/'
  }
  return value
}

function shouldUseSecureCookie(request: Request): boolean {
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
  if (forwardedProto) return forwardedProto === 'https'
  const url = new URL(request.url)
  return url.protocol === 'https:'
}

export async function handlePrmAuth(
  request: Request,
  action: string,
): Promise<Response> {
  try {
    if (request.method !== 'POST') {
      return Response.json({ error: 'Method not allowed.' }, { status: 405 })
    }
    await rateLimit('auth', request)
    const raw = await request.text()
    if (raw.length > 4096) {
      throw new CmsError('Request is too large.', 'BAD_REQUEST')
    }
    const data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    const secure = shouldUseSecureCookie(request)

    if (action === 'logout') {
      const session = await resolveSession(request)
      if (session.isAuthenticated && session.user?.id) {
        await recordAdminAudit({
          action: 'prm.logout',
          actor: session.user.id,
        })
      }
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

    let user: {
      id: string
      email?: string
      name?: string
      role?: string
    } | null = null
    if (action === 'setup') {
      const created = await setupOwner(data)
      if (
        typeof data.instanceName === 'string' &&
        data.instanceName.trim().length > 0
      ) {
        const { updatePrmInstanceSettings } = await import('./instance.server')
        updatePrmInstanceSettings({ name: data.instanceName.trim() })
      }
      user = created
    } else if (action === 'login') {
      const credentials = z
        .object({
          email: z.string().trim().min(1).max(254),
          password: passwordSchema,
        })
        .parse(data)
      user = await verifyCredentials(credentials.email, credentials.password)
      if (!user) {
        throw new CmsError('Email or password is incorrect.', 'UNAUTHORIZED')
      }
    } else if (action === 'invite') {
      const invite = z
        .object({
          token: z.string().min(1).max(200),
          password: passwordSchema,
        })
        .parse(data)
      user = await acceptInvite(invite.token, invite.password)
      await recordAdminAudit({
        action: 'prm.invite.accepted',
        actor: user.id,
        target: user.id,
      })
    } else {
      return Response.json({ error: 'Not found.' }, { status: 404 })
    }

    await recordAdminAudit({
      action: 'prm.login',
      actor: user.id,
      target: user.id,
    })

    return Response.json(
      { redirect: safeReturnTo(data.returnTo) },
      {
        headers: {
          'Set-Cookie': issueSessionCookie(user.id, {
            secret: getAuthSecret(),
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
          ? 'Please enter a valid email and a password of at least 8 characters.'
          : status === 500
            ? 'Unable to complete sign-in. Please try again.'
            : e instanceof Error
              ? e.message
              : 'Request failed.'
    return Response.json(
      { error },
      { status, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export { createDbUser, listDbUsers, setDbUserDisabled }
