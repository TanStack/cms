import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { ensureRegistered } from './cms.config'

// kody.app.entry — the whole adapter. The node:http wrapper from the monorepo
// starter's server.ts is gone; the handler it wrapped is already a fetch
// handler, and Kody's entry contract is a default-exported `{ fetch }` that
// receives the mount-stripped Request (spec §3.1 step 2, D8).
//
// Registration is lazy so the first request (not module load) constructs the
// CMS and its Postgres pool — this is also where a request-scoped secret could
// be captured if §9-U1 takes that branch.
let handler: ((request: Request) => Promise<Response>) | undefined

export default {
  async fetch(request: Request): Promise<Response> {
    if (!handler) {
      ensureRegistered()
      handler = createCmsApiHandler()
    }
    return handler(request)
  },
}
