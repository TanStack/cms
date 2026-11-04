/**
 * Optional DB-driven auth provider (`createDbAuth`) — a batteries-included
 * path for apps with no external IdP.
 *
 * It OWNS a user table (`auth_users`: id, email, scrypt password hash, role,
 * createdAt, …) and returns a `CmsAuthConfig` you drop straight into
 * `defineCms({ auth: createDbAuth({ secret }) })`. Nothing activates unless an
 * app opts in: the default BYO-`getUser` + dev-admin behavior is untouched.
 *
 * Passwords are hashed with scrypt from `node:crypto` (no new dependency);
 * only the salted hash is stored, never plaintext, and it is never logged.
 *
 * Session issuance is intentionally minimal: a stateless HMAC-signed cookie
 * (`<userId>.<expiryMs>.<sig>`), verified in `getUser`. This keeps the provider
 * self-contained; an app that wants rotation/revocation can set
 * `session: false` and manage its own session, calling `verifyCredentials`.
 *
 * Server-only.
 */
import {
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import { CmsError } from '../errors'
import { normalizeSession } from '../lib/auth'
import { requireStorageCapability } from '../storage/capabilities'
import { rateLimit } from './security'
import { getStorage } from './storage'
import type {
  CmsAuthConfig,
  CmsSessionInput,
  CmsUser,
  ComponentType,
} from '../lib/auth'
import type { AuthUserRecord } from '../storage/types'

// ---- password hashing (scrypt via node:crypto) --------------------------

const SCRYPT_N = 16384
const SCRYPT_r = 8
const SCRYPT_p = 1
const KEY_LEN = 64

/** `scrypt$N$r$p$<saltHex>$<keyHex>`. Self-describing so params can evolve. */
export function hashPassword(password: string): string {
  if (!password || password.length < 8) {
    throw new CmsError(
      'Password must be at least 8 characters.',
      'VALIDATION_FAILED',
    )
  }
  const salt = randomBytes(16)
  const key = scryptSync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_r,
    p: SCRYPT_p,
  })
  return `scrypt$${SCRYPT_N}$${SCRYPT_r}$${SCRYPT_p}$${salt.toString('hex')}$${key.toString('hex')}`
}

/** Constant-time verify of a plaintext password against a stored hash. */
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, n, r, p, saltHex, keyHex] = parts
  try {
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(keyHex, 'hex')
    const actual = scryptSync(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    })
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    )
  } catch {
    return false
  }
}

// ---- stateless signed-cookie session ------------------------------------

const DEFAULT_COOKIE = 'cms_session'
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

function sign(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url')
}

function sessionToken(
  userId: string,
  expiresAt: number,
  secret: string,
): string {
  const payload = `${userId}.${expiresAt}`
  return `${payload}.${sign(payload, secret)}`
}

function verifyToken(token: string, secret: string): string | null {
  const idx = token.lastIndexOf('.')
  if (idx < 0) return null
  const payload = token.slice(0, idx)
  const sig = token.slice(idx + 1)
  const expected = sign(payload, secret)
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  const [userId, expiresRaw] = payload.split('.')
  if (!userId || !expiresRaw) return null
  if (!Number.isFinite(Number(expiresRaw)) || Number(expiresRaw) <= Date.now())
    return null
  return userId
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim())
    }
  }
  return null
}

// ---- user management (create / invite / sign-in / disable) --------------

function toUser(record: AuthUserRecord): CmsUser {
  return {
    id: record.id,
    ...(record.name ? { name: record.name } : {}),
    email: record.email,
    role: record.role,
    isAdmin: record.role === 'admin',
  }
}

function assertKnownRole(role: string): string {
  const probe = normalizeSession({
    isAuthenticated: true,
    isAdmin: false,
    role,
    user: { id: 'probe' },
  })
  if (!probe.role) {
    throw new CmsError(`Unknown role: ${role}`, 'VALIDATION_FAILED')
  }
  return probe.role
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new CmsError('A valid email is required.', 'VALIDATION_FAILED')
  }
  return normalized
}

function hashToken(token: string): string {
  return createHmac('sha256', 'invite').update(token).digest('hex')
}

export interface CreateUserInput {
  email: string
  name?: string
  role: string
  /** Set an initial password now, or omit to issue an invite token. */
  password?: string
}

export interface DbAuthUserSummary {
  id: string
  email: string
  name?: string
  role: string
  disabled: boolean
  /** True while the account is awaiting an invite/reset to set a password. */
  pending: boolean
  createdAt: string
  updatedAt: string
}

function summarize(u: AuthUserRecord): DbAuthUserSummary {
  return {
    id: u.id,
    email: u.email,
    ...(u.name ? { name: u.name } : {}),
    role: u.role,
    disabled: Boolean(u.disabledAt),
    pending: !u.passwordHash,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  }
}

/**
 * Create a user. With a `password`, the account is active immediately;
 * without one, an invite token is returned ONCE (store/send it) and the user
 * sets their password via `acceptInvite`.
 */
export async function createDbUser(
  input: CreateUserInput,
): Promise<{ user: DbAuthUserSummary; inviteToken?: string }> {
  const email = normalizeEmail(input.email)
  const role = assertKnownRole(input.role)
  const storage = requireStorageCapability(await getStorage(), 'authUsers')
  if (await storage.getAuthUserByEmail(email)) {
    throw new CmsError(`A user with email ${email} already exists.`, 'CONFLICT')
  }
  const now = new Date().toISOString()
  let inviteToken: string | undefined
  const record: AuthUserRecord = {
    id: randomUUID(),
    email,
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    role,
    createdAt: now,
    updatedAt: now,
  }
  if (input.password) {
    record.passwordHash = hashPassword(input.password)
  } else {
    inviteToken = randomBytes(24).toString('base64url')
    record.inviteTokenHash = hashToken(inviteToken)
    record.inviteExpiresAt = new Date(
      Date.now() + DEFAULT_MAX_AGE_MS,
    ).toISOString()
  }
  await storage.putAuthUser(record)
  return { user: summarize(record), ...(inviteToken ? { inviteToken } : {}) }
}

/** Set a password from a (single-use) invite/reset token. */
export async function acceptInvite(
  token: string,
  password: string,
): Promise<DbAuthUserSummary> {
  const storage = await getStorage()
  return storage.transaction(async (baseTx) => {
    const tx = requireStorageCapability(baseTx, 'authUsers')
    const record = await tx.getAuthUserByInviteTokenHash(hashToken(token))
    if (
      !record ||
      record.disabledAt ||
      (record.inviteExpiresAt &&
        Date.parse(record.inviteExpiresAt) < Date.now())
    ) {
      throw new CmsError('Invalid or expired invite token.', 'UNAUTHORIZED')
    }
    const now = new Date().toISOString()
    const updated: AuthUserRecord = {
      ...record,
      passwordHash: hashPassword(password),
      inviteTokenHash: undefined,
      inviteExpiresAt: undefined,
      updatedAt: now,
    }
    await tx.putAuthUser(updated)
    return summarize(updated)
  })
}

export async function listDbUsers(): Promise<Array<DbAuthUserSummary>> {
  const storage = requireStorageCapability(await getStorage(), 'authUsers')
  return (await storage.listAuthUsers()).map(summarize)
}

export async function setDbUserDisabled(
  id: string,
  disabled: boolean,
): Promise<boolean> {
  const storage = requireStorageCapability(await getStorage(), 'authUsers')
  const record = await storage.getAuthUserById(id)
  if (!record) return false
  await storage.putAuthUser({
    ...record,
    disabledAt: disabled ? new Date().toISOString() : undefined,
    updatedAt: new Date().toISOString(),
  })
  return true
}

/**
 * Verify an email + password. Returns the user on success, or `null` for a
 * bad credential, a disabled account, or an account without a password
 * (pending invite). Never reveals which.
 */
export async function verifyCredentials(
  email: string,
  password: string,
): Promise<CmsUser | null> {
  const storage = requireStorageCapability(await getStorage(), 'authUsers')
  const record = await storage.getAuthUserByEmail(email.trim().toLowerCase())
  if (!record || !record.passwordHash || record.disabledAt) return null
  if (!verifyPassword(password, record.passwordHash)) return null
  return toUser(record)
}

// ---- the provider -------------------------------------------------------

export interface DbAuthOptions {
  /**
   * HMAC secret for signing the session cookie. Defaults to
   * `process.env.CMS_AUTH_SECRET`. Required (and must be set) when
   * `session` is not `false`.
   */
  secret?: string
  /** Session cookie name. Default `cms_session`. */
  cookieName?: string
  /** Session lifetime in ms. Default 7 days. */
  maxAgeMs?: number
  /**
   * Use the built-in signed-cookie session. Default `true`. Set `false` to
   * let the app own sessions entirely (then provide your own `getUser`, using
   * `verifyCredentials`); the returned provider's `getUser` returns `null`.
   */
  session?: boolean
  /** Role for authenticated users with no CMS role. Forwarded to `CmsAuthConfig`. */
  defaultRole?: string
  /** Optional header control, forwarded to `CmsAuthConfig`. */
  HeaderControl?: ComponentType<{ session: CmsSessionInput }>
}

/** Build and sign a session cookie `Set-Cookie` value for `userId`. */
export function issueSessionCookie(
  userId: string,
  options: {
    secret: string
    cookieName?: string
    maxAgeMs?: number
    secure?: boolean
  },
): string {
  const maxAge = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  const token = sessionToken(userId, Date.now() + maxAge, options.secret)
  const name = options.cookieName ?? DEFAULT_COOKIE
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax;${options.secure === false ? '' : ' Secure;'} Max-Age=${Math.floor(maxAge / 1000)}`
}

/** Clear the session cookie. */
export function clearSessionCookie(
  cookieName = DEFAULT_COOKIE,
  options: { secure?: boolean } = {},
): string {
  return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax;${options.secure === false ? '' : ' Secure;'} Max-Age=0`
}

/**
 * The DB-driven auth provider. Opt in with
 * `defineCms({ auth: createDbAuth({ secret }) })`.
 */
export function createDbAuth(options: DbAuthOptions = {}): CmsAuthConfig {
  const useSession = options.session !== false
  const cookieName = options.cookieName ?? DEFAULT_COOKIE
  const secret = options.secret ?? process.env.CMS_AUTH_SECRET
  if (useSession && !secret) {
    throw new CmsError(
      'createDbAuth requires a `secret` (or CMS_AUTH_SECRET) to sign session cookies. Pass `session: false` to manage sessions yourself.',
      'VALIDATION_FAILED',
    )
  }
  return {
    ...(options.defaultRole ? { defaultRole: options.defaultRole } : {}),
    ...(options.HeaderControl
      ? // oxlint-disable-next-line typescript/no-explicit-any -- structural component type
        { HeaderControl: options.HeaderControl as any }
      : {}),
    getUser: async ({ request }) => {
      if (!useSession || !secret) return null
      const raw = readCookie(request, cookieName)
      if (!raw) return null
      const userId = verifyToken(raw, secret)
      if (!userId) {
        await rateLimit('auth', request)
        return null
      }
      const storage = requireStorageCapability(await getStorage(), 'authUsers')
      const record = await storage.getAuthUserById(userId)
      if (!record || record.disabledAt) return null
      return toUser(record)
    },
  }
}
