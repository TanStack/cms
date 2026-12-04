import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { ensureNeonRegistered } from './cms.config'
import { primeDatabaseUrl } from './secrets'

// kody.app.entry — the whole adapter. The node:http wrapper from the monorepo
// starter's server.ts is gone; the handler it wrapped is already a fetch
// handler, and Kody's entry contract is a default-exported `{ fetch }` that
// receives the mount-stripped Request (spec §3.1 step 2, D8).
//
// Registration is lazy so the first request (not module load) constructs the
// CMS and its Neon pool. `env` carries the CMS_DATABASE_URL package secret
// (request-scoped on Kody), so we prime it from `env` before registration
// reads it (§9-U1). `pg` is never imported: a Neon-backed pool is injected,
// which makes the store skip its `pg` import under workerd (§9-U2).
let handler: ((request: Request) => Promise<Response>) | undefined

export default {
  async fetch(
    request: Request,
    env?: Record<string, unknown>,
  ): Promise<Response> {
    if (!handler) {
      primeDatabaseUrl(env)
      ensureNeonRegistered()
      handler = createCmsApiHandler()
    }
    return handler(request)
  },
}
