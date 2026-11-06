import { createServerOnlyFn } from '@tanstack/react-start'
import { reportReadAccess } from './report-access'
import { collections } from './model'
import type {
  ChangeHookArgs,
  CmsCollectionRuntime,
  Collection,
  CollectionAccess,
  Doc,
} from '@tanstack/cms-core'

/**
 * The server-bound half of every Base collection: audit each write and
 * delete, and recheck the session's collection rules on every returned
 * document (the CMS public-site query path intentionally serves published
 * records).
 */
function baseHooks(name: string): NonNullable<CmsCollectionRuntime['hooks']> {
  return {
    afterChange: createServerOnlyFn(
      async ({ id, operation }: ChangeHookArgs) => {
        const { currentSession, recordAdminAudit } =
          await import('@tanstack/cms-core/server')
        const session = currentSession()
        if (session?.user)
          await recordAdminAudit({
            action: `base.document.${operation}`,
            target: `${name}/${id}`,
            actor: session.user.id,
          })
      },
    ),
    afterDelete: createServerOnlyFn(
      async ({ id }: { id: string; actor: string }) => {
        const { currentSession, recordAdminAudit } =
          await import('@tanstack/cms-core/server')
        const session = currentSession()
        if (session?.user)
          await recordAdminAudit({
            action: 'base.document.delete',
            target: `${name}/${id}`,
            actor: session.user.id,
          })
      },
    ),
    postRead: createServerOnlyFn(async ({ doc }: { doc: Doc; id: string }) => {
      const { currentSession, assertCollectionAccess } =
        await import('@tanstack/cms-core/server')
      const session = currentSession()
      if (session) assertCollectionAccess(session, name, 'read', doc)
      return doc
    }),
  }
}

/** Access rules that read the live config, so they can't sit in the model. */
const serverAccess: Record<string, CollectionAccess> = {
  reports: { read: reportReadAccess },
}

/** The Interfaces collection is the CMS's own; it gets no Base hooks. */
const unhooked = new Set(['interfaces'])

/** The runtime half of collection `name` (also for a schema added later). */
export function collectionRuntime(name: string): CmsCollectionRuntime {
  if (unhooked.has(name)) return {}
  return {
    hooks: baseHooks(name),
    ...(serverAccess[name] ? { access: serverAccess[name] } : {}),
  }
}

/** The runtime config's `collections`: the server-bound half of each template. */
export const collectionRuntimes = Object.fromEntries(
  collections.map((c) => [c.name, collectionRuntime(c.name)]),
)

/** `collection` with its runtime half attached, as `defineCms` attaches it. */
export function withCollectionRuntime(collection: Collection): Collection {
  const { hooks, access } = collectionRuntime(collection.name)
  return {
    ...collection,
    ...(hooks ? { hooks: { ...collection.hooks, ...hooks } } : {}),
    ...(access ? { access: { ...collection.access, ...access } } : {}),
  }
}
