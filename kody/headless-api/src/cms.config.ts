import { defineCms } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'
import { createPostgresStorage } from '@tanstack/cms-store-postgres'
import { definition } from './cms.definition'
import { getDatabaseUrl } from './secrets'
import { seed } from './seed'

// Kody variant of starters/headless-api. Differences from the monorepo starter
// (spec §3.1): no `dataDir`/embedded storage — external Postgres via the
// resolver form so the connection string is read from the Kody secret at
// runtime and never baked in (D2). Header-role auth is unchanged (D5).
export function registerHeadlessCms() {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const role = request.headers.get('x-cms-role')
      if (role) {
        return { id: `actor-${role}`, name: role, role }
      }
      return null
    },
  }

  return defineCms(definition, {
    blockTypes: [],
    auth,
    seed,
    // `connectionString` accepts a resolver, so the secret stays out of the
    // build and is read at connect time (store-postgres types.ts:85).
    storage: createPostgresStorage({
      connectionString: () => getDatabaseUrl(),
    }),
  })
}

// Register at most once per isolate so the fetch handler and the jobs share a
// single CMS instance / Postgres pool instead of re-creating it per request or
// per tick.
let registered = false
export function ensureRegistered(): void {
  if (registered) return
  registerHeadlessCms()
  registered = true
}
