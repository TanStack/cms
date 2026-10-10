/**
 * Roles and permissions. Client-safe, so the UI can hide what a user can't do;
 * the server enforces the same table on every operation.
 *
 * Built-in roles, from least to most access:
 * - `viewer` — read everything in the admin, including drafts.
 * - `author` — create and edit content; saves go to review, no publishing.
 * - `editor` — publish, delete, and decide the review queue.
 * - `admin`  — everything, including API keys and settings.
 *
 * Apps can add or override roles with `defineCms({ roles })`, and narrow any
 * action per collection with `collection.access` / per field with
 * `field.access`.
 */
import { isCollectionReadOnly } from '../schema'
import type { CmsSession } from './auth'

export const PERMISSIONS = [
  /** Admin UI and API reads, including drafts and pending changes. */
  'content.read',
  /** Create and edit documents (staged for review without `content.publish`). */
  'content.write',
  /** Commit changes live: publish, unpublish, schedule, restore. */
  'content.publish',
  'content.delete',
  /** Approve or reject staged changes in the review queue. */
  'review.decide',
  'media.upload',
  'media.delete',
  /** AI features: the content agent, on-page AI, image generation, MCP. */
  'agent.use',
  /** API keys and other settings. */
  'settings.manage',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export type BuiltInRole = 'viewer' | 'author' | 'editor' | 'admin'

export const ROLE_PERMISSIONS: Record<
  BuiltInRole,
  ReadonlyArray<Permission>
> = {
  viewer: ['content.read'],
  author: ['content.read', 'content.write', 'media.upload', 'agent.use'],
  editor: [
    'content.read',
    'content.write',
    'content.publish',
    'content.delete',
    'review.decide',
    'media.upload',
    'media.delete',
    'agent.use',
  ],
  admin: PERMISSIONS,
}

/**
 * Per-collection actions `collection.access` can restrict. `create` and
 * `update` fall back to the `write` rule when they aren't set.
 */
export type CollectionAction =
  | 'read'
  | 'write'
  | 'create'
  | 'update'
  | 'publish'
  | 'delete'

export interface AccessRuleContext {
  session: CmsSession
  /** The document being acted on, when the caller has it. */
  doc?: Record<string, unknown> | null
}

/**
 * A role allow-list, or a predicate (Payload-style access function). Omitted
 * actions fall back to the role's global permissions.
 */
export type AccessRule =
  | ReadonlyArray<string>
  | ((ctx: AccessRuleContext) => boolean)

export type CollectionAccess = Partial<Record<CollectionAction, AccessRule>>

export interface FieldAccess {
  /** Who can see this field, in the admin and in public API responses alike. */
  read?: AccessRule
  /** Who can change this field; others' edits to it are ignored. */
  write?: AccessRule
}

const ACTION_PERMISSION: Record<CollectionAction, Permission> = {
  read: 'content.read',
  write: 'content.write',
  create: 'content.write',
  update: 'content.write',
  publish: 'content.publish',
  delete: 'content.delete',
}

/** Permissions granted to `role`, honoring `defineCms({ roles })` overrides. */
export function permissionsForRole(
  role: string | null | undefined,
  customRoles?: Record<string, ReadonlyArray<Permission>>,
): Array<Permission> {
  if (!role) return []
  const custom = customRoles?.[role]
  if (custom) return [...custom]
  return [...(ROLE_PERMISSIONS[role as BuiltInRole] ?? [])]
}

export function hasPermission(
  session: Pick<CmsSession, 'permissions'> | null | undefined,
  permission: Permission,
): boolean {
  return Boolean(session?.permissions?.includes(permission))
}

export function checkRule(
  rule: AccessRule | undefined,
  session: CmsSession,
  doc?: Record<string, unknown> | null,
): boolean | undefined {
  if (rule === undefined) return undefined
  if (typeof rule === 'function') return rule({ session, doc })
  return session.role != null && rule.includes(session.role)
}

/** Whether `session` may see `field` (its `access.read` rule; no rule allows it). */
export function canReadField(
  field: { access?: FieldAccess },
  session: CmsSession,
  doc?: Record<string, unknown> | null,
): boolean {
  return checkRule(field.access?.read, session, doc) !== false
}

/**
 * Whether `session` may change `field`. A field the session can't read is
 * never writable, so hidden values can't be blanked by a save.
 */
export function canWriteField(
  field: { access?: FieldAccess },
  session: CmsSession,
  doc?: Record<string, unknown> | null,
): boolean {
  return (
    canReadField(field, session, doc) &&
    checkRule(field.access?.write, session, doc) !== false
  )
}

/**
 * Whether `session` may perform `action` on `collection`: the global
 * permission, then the collection's own rule, then API-key collection scope.
 */
export function canAccessCollection(
  session: CmsSession,
  collection:
    | {
        name: string
        access?: CollectionAccess
        readOnly?: boolean
        storage?: { readOnly?: boolean }
      }
    | undefined,
  action: CollectionAction,
  doc?: Record<string, unknown> | null,
): boolean {
  if (!hasPermission(session, ACTION_PERMISSION[action])) return false
  if (action !== 'read' && isCollectionReadOnly(collection)) {
    return false
  }
  if (!collection) return true
  if (
    session.scope?.collections &&
    !session.scope.collections.includes(collection.name)
  ) {
    return false
  }
  const access = collection.access
  const rule =
    action === 'create' || action === 'update'
      ? (access?.[action] ?? access?.write)
      : access?.[action]
  if (action === 'read' && doc === undefined && typeof rule === 'function') {
    return true
  }
  return checkRule(rule, session, doc) ?? true
}
