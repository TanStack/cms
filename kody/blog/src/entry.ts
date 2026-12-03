import { getDocument, listDocuments } from '@tanstack/cms-core/read'
import { kody, packageContext } from 'kody:runtime'
import { getConnectionString, makeReadStore, setConnectionString } from './db'
import { renderHome, renderNotFound, renderPost } from './render'

// Public blog read worker, built on @tanstack/cms-core/read: a tiny ReadStore
// over Neon (HTTP) + the shared renderers. No CMS engine, no WebSocket pool.

const base = String(packageContext?.appBasePath ?? '').replace(/\/+$/, '')

async function isOwner(): Promise<boolean> {
  try {
    const me = await kody.metaGetCurrentUser({})
    return me?.role != null
  } catch {
    return false
  }
}

function page(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

export default {
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/'

    if (path.endsWith('/healthz')) return Response.json({ ok: true })

    if (request.method === 'POST' && path.endsWith('/_setup')) {
      if (!(await isOwner())) return new Response('owner only', { status: 403 })
      const body = (await request.text()).trim()
      if (!/^postgres(ql)?:\/\//.test(body)) {
        return new Response('expected a postgres:// connection string', {
          status: 400,
        })
      }
      await setConnectionString(body)
      return Response.json({ ok: true, saved: true })
    }

    const conn = await getConnectionString()
    if (!conn) {
      return new Response(
        'Database not configured. Owner: POST the Neon connection string to /_setup.',
        { status: 503, headers: { 'content-type': 'text/plain' } },
      )
    }

    try {
      const store = makeReadStore(conn)

      const postMatch = /\/post\/([^/]+)$/.exec(path)
      if (postMatch) {
        const id = decodeURIComponent(postMatch[1])
        const doc = await getDocument(store, 'post', id, {
          publishedOnly: true,
        })
        return doc
          ? page(renderPost(base, doc))
          : page(renderNotFound(base), 404)
      }

      if (path === '/' || path === '') {
        const home = await getDocument(store, 'page', 'home')
        const posts = await listDocuments(store, 'post', { limit: 50 })
        return page(renderHome(base, home, posts))
      }

      return page(renderNotFound(base), 404)
    } catch (err) {
      return new Response(
        `render failed: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`,
        { status: 500, headers: { 'content-type': 'text/plain' } },
      )
    }
  },
}
