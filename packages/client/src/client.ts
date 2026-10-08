/**
 * `@tanstack/cms-client` — framework-agnostic typed client for the CMS API.
 *
 * Zero runtime dependencies: just `fetch`. This is the shared foundation
 * every UI framework builds on (`@tanstack/cms-ui-react` uses server
 * functions in-process, but `@tanstack/cms-ui-vue` — or a mobile app, or a
 * script — uses this over HTTP).
 *
 * ```ts
 * import { createCmsClient } from '@tanstack/cms-client'
 *
 * const cms = createCmsClient({ baseUrl: 'https://cms.example.com/api' })
 * const { result } = await cms.op('listPublicDocs', {})
 * ```
 */
import type { CmsOpName, OpInput, OpOutput } from '@tanstack/cms-api'

export interface CmsClientOptions {
  /** Base URL of the mounted API handler, e.g. `https://cms.example.com/api`. */
  baseUrl: string
  /** fetch implementation (defaults to global fetch). */
  fetch?: typeof fetch
  /**
   * Return an `Authorization` header value for the request, or undefined for
   * anonymous calls. Called per request so tokens can rotate.
   */
  getAuthHeader?: () => string | undefined | Promise<string | undefined>
}

export interface CmsApiResponse<T> {
  result: T
}

export class CmsApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'CmsApiError'
    this.status = status
  }
}

export interface CmsClient {
  /**
   * Call a CMS operation by name. POSTs a JSON body to `/api/ops/:name`.
   * Fully typed per operation.
   */
  op: <N extends CmsOpName>(name: N, input: OpInput<N>) => Promise<OpOutput<N>>
  /** Raw fetch against the API base (for media URLs etc.). */
  fetch: (path: string, init?: RequestInit) => Promise<Response>
}

export function createCmsClient(options: CmsClientOptions): CmsClient {
  const baseUrl = options.baseUrl.replace(/\/$/, '')
  const doFetch = options.fetch ?? fetch

  async function authedFetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    const auth = await options.getAuthHeader?.()
    if (auth) headers.set('Authorization', auth)
    return doFetch(`${baseUrl}${path}`, { ...init, headers })
  }

  return {
    fetch: authedFetch,

    async op(name, input) {
      // POST with a JSON body works for every operation; the handler also
      // accepts GET with query params for GET-method operations.
      const res = await authedFetch(`/api/ops/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input ?? {}),
      })
      const body = (await res.json().catch(() => ({}))) as {
        result?: unknown
        error?: string
      }
      if (!res.ok) {
        throw new CmsApiError(body.error ?? `Request failed`, res.status)
      }
      return body.result as never
    },
  }
}
