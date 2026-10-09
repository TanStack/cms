import { describe, expect, it } from 'vitest'
import {
  PERMISSIONS,
  canAccessCollection,
  hasPermission,
  normalizeSession,
  permissionsForRole,
} from '../src/index'
import type { CollectionAccess } from '../src/index'

const as = (role: string | null, extra: Record<string, unknown> = {}) =>
  normalizeSession({
    isAuthenticated: true,
    isAdmin: role === 'admin',
    user: { id: `u-${role}`, name: String(role), role: role ?? undefined },
    ...extra,
  })

describe('roles', () => {
  it('built-in roles grant increasing permissions', () => {
    expect(permissionsForRole('viewer')).toEqual(['content.read'])
    expect(permissionsForRole('author')).toContain('content.write')
    expect(permissionsForRole('author')).not.toContain('content.publish')
    expect(permissionsForRole('editor')).toContain('review.decide')
    expect(permissionsForRole('editor')).not.toContain('settings.manage')
    expect(permissionsForRole('admin')).toEqual([...PERMISSIONS])
    expect(permissionsForRole('customer')).toEqual([])
    expect(permissionsForRole(null)).toEqual([])
  })

  it('custom roles override and extend', () => {
    const roles = { reviewer: ['content.read', 'review.decide'] as const }
    expect(permissionsForRole('reviewer', roles)).toEqual([
      'content.read',
      'review.decide',
    ])
  })

  it('normalizeSession derives role and permissions', () => {
    const s = as('editor')
    expect(s.role).toBe('editor')
    expect(hasPermission(s, 'content.publish')).toBe(true)
    expect(hasPermission(as('customer'), 'content.read')).toBe(false)
    expect(as('customer').role).toBeNull()
    expect(
      normalizeSession({ isAuthenticated: false, isAdmin: false, user: null })
        .permissions,
    ).toEqual([])
  })
})

describe('collection access', () => {
  const post = { name: 'post' }

  it('falls back to global permissions', () => {
    expect(canAccessCollection(as('viewer'), post, 'read')).toBe(true)
    expect(canAccessCollection(as('viewer'), post, 'update')).toBe(false)
    expect(canAccessCollection(as('author'), post, 'create')).toBe(true)
    expect(canAccessCollection(as('author'), post, 'publish')).toBe(false)
  })

  it('role lists narrow an action', () => {
    const access: CollectionAccess = { publish: ['admin'] }
    const c = { name: 'settings', access }
    expect(canAccessCollection(as('editor'), c, 'publish')).toBe(false)
    expect(canAccessCollection(as('admin'), c, 'publish')).toBe(true)
  })

  it('create/update fall back to write, and can be set separately', () => {
    const writeOnly = { name: 'x', access: { write: ['admin'] } }
    expect(canAccessCollection(as('editor'), writeOnly, 'create')).toBe(false)
    expect(canAccessCollection(as('editor'), writeOnly, 'update')).toBe(false)

    const split = {
      name: 'x',
      access: { create: ['admin'], update: ['editor', 'admin'] },
    }
    expect(canAccessCollection(as('editor'), split, 'create')).toBe(false)
    expect(canAccessCollection(as('editor'), split, 'update')).toBe(true)
  })

  it('predicates see the session and document', () => {
    const own = {
      name: 'post',
      access: {
        update: ({ session, doc }) =>
          session.role === 'admin' || doc?.ownerId === session.user?.id,
      } satisfies CollectionAccess,
    }
    const author = as('author')
    expect(
      canAccessCollection(author, own, 'update', { ownerId: 'u-author' }),
    ).toBe(true)
    expect(
      canAccessCollection(author, own, 'update', { ownerId: 'other' }),
    ).toBe(false)
  })

  it('a rule never grants more than the global permission', () => {
    const c = { name: 'x', access: { delete: ['author'] } }
    expect(canAccessCollection(as('author'), c, 'delete')).toBe(false)
  })

  it('API key scope limits collections', () => {
    const scoped = as('editor', { scope: { collections: ['post'] } })
    expect(canAccessCollection(scoped, { name: 'post' }, 'read')).toBe(true)
    expect(canAccessCollection(scoped, { name: 'page' }, 'read')).toBe(false)
  })
})
