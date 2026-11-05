/**
 * Provider-agnostic user→role mapping.
 *
 * Identity is bring-your-own (`auth.getUser`); this layer owns ROLE
 * assignment. A stored mapping ties an external identity — a stable user id
 * and/or email — to a CMS role, optionally scoped to collections (mirroring
 * API-key scoping in `server/auth.ts`). When `auth.roleMapping` is enabled the
 * CMS resolves the role from the mapping during session normalization.
 *
 * Admin-only CRUD (gated on `settings.manage`) backs the "who has access"
 * admin screen.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { getCmsConfig } from '../config'
import { CmsError } from '../errors'
import { normalizeSession } from '../lib/auth'
import { requireStorageCapability } from '../storage/capabilities'
import { getStorage } from './storage'
import type { CmsSessionScope, CmsUser } from '../lib/auth'
import type { UserRoleMappingRecord } from '../storage/types'

function normalizeEmail(email: string | undefined | null): string | undefined {
  const trimmed = email?.trim().toLowerCase()
  return trimmed ? trimmed : undefined
}

/** Validate `role` against the built-in + custom roles; throws if unknown. */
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

function assertKnownCollections(collections: Array<string> | undefined): void {
  const known = getCmsConfig().collections
  for (const c of collections ?? []) {
    if (!known[c])
      throw new CmsError(`Unknown collection: ${c}`, 'VALIDATION_FAILED')
  }
}

export interface SetUserRoleInput {
  /** Provider's stable user id. At least one of `userId` / `email` is required. */
  userId?: string
  email?: string
  role: string
  /** Limit the mapping to these collections. */
  collections?: Array<string>
}

/**
 * The role + scope a mapping resolves to, or `null` when there's no match.
 * `scope.collections` is omitted when the mapping is unscoped (all collections).
 */
export interface ResolvedUserRole {
  role: string
  scope?: CmsSessionScope
}

/**
 * Resolve the stored mapping for a user: by stable id first (most reliable),
 * then by lower-cased email. Returns `null` when nothing matches.
 */
export async function resolveUserRole(
  user: Pick<CmsUser, 'id' | 'email'> | null | undefined,
): Promise<ResolvedUserRole | null> {
  if (!user) return null
  const storage = requireStorageCapability(await getStorage(), 'userRoles')
  let record: UserRoleMappingRecord | null = null
  if (user.id) record = await storage.getUserRoleMappingByUserId(user.id)
  const email = normalizeEmail(user.email)
  if (!record && email) {
    record = await storage.getUserRoleMappingByEmail(email)
  }
  if (!record) return null
  return {
    role: record.role,
    ...(record.collections?.length
      ? { scope: { collections: record.collections } }
      : {}),
  }
}

/** Summary shape returned to the admin (identical to the stored record). */
export type UserRoleMappingSummary = UserRoleMappingRecord

export async function listUserRoleMappings(): Promise<
  Array<UserRoleMappingSummary>
> {
  const storage = requireStorageCapability(await getStorage(), 'userRoles')
  return storage.listUserRoleMappings()
}

/**
 * Create or update a mapping. Keyed on the (userId, email) identity: setting a
 * role for an identity that already has a mapping updates it in place rather
 * than creating a duplicate.
 */
export async function setUserRole(
  input: SetUserRoleInput,
): Promise<UserRoleMappingSummary> {
  const userId = input.userId?.trim() || undefined
  const email = normalizeEmail(input.email)
  if (!userId && !email) {
    throw new CmsError(
      'A user id or email is required to map a role.',
      'VALIDATION_FAILED',
    )
  }
  const role = assertKnownRole(input.role)
  assertKnownCollections(input.collections)
  const storage = requireStorageCapability(await getStorage(), 'userRoles')
  const existing =
    (userId && (await storage.getUserRoleMappingByUserId(userId))) ||
    (email && (await storage.getUserRoleMappingByEmail(email))) ||
    null
  const now = new Date().toISOString()
  const record: UserRoleMappingRecord = {
    id: existing?.id ?? randomUUID(),
    ...(userId ? { userId } : {}),
    ...(email ? { email } : {}),
    role,
    ...(input.collections?.length ? { collections: input.collections } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  await storage.putUserRoleMapping(record)
  return record
}

export async function removeUserRole(id: string): Promise<boolean> {
  const storage = requireStorageCapability(await getStorage(), 'userRoles')
  const existing = (await storage.listUserRoleMappings()).some(
    (m) => m.id === id,
  )
  if (!existing) return false
  await storage.deleteUserRoleMapping(id)
  return true
}
