/**
 * Plain JSON-RPC over the CMS operations, used by the in-page WebMCP tool
 * handlers (which run in the browser and can't touch the server store
 * directly). POST { op, input } → { result } | { error }.
 */
import { createFileRoute } from '@tanstack/react-router'
import { opSchemas } from '../ops'
import { runOp } from '../server/cms-ops'
import { requireAdmin } from '../server/auth'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export const Route = createFileRoute('/api/cms')({
  server: {
    handlers: {
      GET: () =>
        json({
          ops: opSchemas.map((o) => ({
            name: o.name,
            description: o.description,
          })),
        }),
      POST: async ({ request }: { request: Request }) => {
        let body: { op?: string; input?: unknown }
        try {
          body = await request.json()
        } catch {
          return json({ error: 'Invalid JSON body' }, 400)
        }
        const op = opSchemas.find((o) => o.name === body.op)
        if (!op) return json({ error: `Unknown op: ${body.op}` }, 400)
        if (
          op.name === 'create_document' ||
          op.name === 'update_document' ||
          op.name === 'delete_document' ||
          op.name === 'unpublish_document' ||
          op.name === 'restore_revision' ||
          op.name === 'schedule_document'
        ) {
          try {
            await requireAdmin(request)
          } catch (e) {
            return json(
              { error: e instanceof Error ? e.message : 'Forbidden' },
              403,
            )
          }
        }
        const parsed = op.inputSchema.safeParse(body.input ?? {})
        if (!parsed.success) {
          return json({ error: parsed.error.message }, 400)
        }
        try {
          const result = runOp(op.name, parsed.data, 'webmcp')
          return json({ result })
        } catch (e) {
          return json(
            { error: e instanceof Error ? e.message : 'Operation failed' },
            400,
          )
        }
      },
    },
  },
})
