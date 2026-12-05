import { defineCms } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'
import { createPostgresStorage } from '@tanstack/cms-store-postgres'
import type { PostgresStorageOptions } from '@tanstack/cms-store-postgres'
import { createNeonPool } from './db'
import { definition } from './cms.definition'
import { getDatabaseUrl } from './secrets'
import { seed } from './seed'

type PgPoolLike = NonNullable<PostgresStorageOptions['pool']>

// Kody variant of starters/headless-api. Differences from the monorepo starter
// (spec §3.1): no `dataDir`/embedded storage — external Postgres, read from the
// Kody secret at runtime and never baked in (D2). Header-role auth is unchanged
// (D5).
//
// Two storage paths, same external Postgres contract:
//   - Kody workerd (the app entry): `pg` cannot load, so the entry builds a
//     Neon-backed `PgPoolLike` and injects it here. Passing `pool` makes the
//     store skip its `pg` import entirely (store-postgres index.ts:250).
//   - Node / local-smoke (no pool passed): the `connectionString` resolver
//     drives the stock `pg` pool against any Postgres. The secret stays out of
//     the build and is read at connect time (store-postgres types.ts:85).
export function registerHeadlessCms(opts: { pool?: PgPoolLike } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const role = request.headers.get('x-cms-role')
      if (role) {
        return { id: `actor-${role}`, name: role, role }
      }
      return null
    },
  }

  const storage = opts.pool
    ? createPostgresStorage({ pool: opts.pool })
    : createPostgresStorage({ connectionString: () => getDatabaseUrl() })

  return defineCms(definition, {
    blockTypes: [],
    auth,
    seed,
    storage,
  })
}

// Register at most once per isolate so the fetch handler and the jobs share a
// single CMS instance / Postgres pool instead of re-creating it per request or
// per tick. On Kody the first caller passes the Neon pool; a later call with no
// pool is a no-op (the instance is already registered).
let registered = false
export function ensureRegistered(opts: { pool?: PgPoolLike } = {}): void {
  if (registered) return
  registerHeadlessCms(opts)
  registered = true
}

// Build the Neon-backed pool from the runtime secret, once. The store owns the
// pool's lifecycle from here (it never closes a host-supplied pool, which is
// what we want for a long-lived isolate shared by fetch + jobs).
let neonPool: PgPoolLike | undefined
export function ensureNeonRegistered(): void {
  if (registered) return
  const url = getDatabaseUrl()
  if (!url) {
    throw new Error(
      'CMS_DATABASE_URL is not set. Set it (a Neon Postgres connection string) as a package secret on this Kody app.',
    )
  }
  neonPool ??= createNeonPool(url)
  ensureRegistered({ pool: neonPool })
}
