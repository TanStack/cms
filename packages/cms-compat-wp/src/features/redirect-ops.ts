/**
 * Apply the redirects a WordPress source implies (old permalinks → new routes)
 * into the CMS redirects collection. Complements the import wizard's *preview*:
 * where the preview only counts redirects, this one writes them. Runtime-only;
 * the engine and the store writer are both loaded lazily.
 */
import { z } from 'zod'
import { defineOp } from '@tanstack/cms-core'

export const APPLY_REDIRECTS_OP = 'compatWpApplyRedirects'

const applyInput = z.object({
  wxr: z.string().min(1).optional(),
  url: z.string().url().optional(),
  /** Target redirects collection (core's `redirectsCollection()` is `redirects`). */
  collection: z.string().default('redirects'),
})

/** Moderator op: compile a source's redirects and write them to the collection. */
export const applyRedirectsOp = defineOp({
  name: APPLY_REDIRECTS_OP,
  method: 'POST',
  access: 'settings.manage',
  description:
    'Compile 301/302 redirects from a WordPress source and write them into the redirects collection.',
  input: applyInput,
  run: async (input) => {
    if (!input.wxr && !input.url) {
      throw new Error('Provide WXR content or a WordPress site URL.')
    }
    const { evacuateWordPress } = await import('@tanstack/cms-migrate-wp')
    const { commitDocument } = await import('@tanstack/cms-core/server')
    const result = await evacuateWordPress({
      ...(input.wxr ? { wxr: input.wxr } : {}),
      ...(input.url ? { url: input.url } : {}),
      target: 'base',
      loadMediaBytes: async () => null,
    })
    let written = 0
    for (const r of result.redirects) {
      await commitDocument(input.collection, `wpr-${written}`, {
        title: `${r.from} -> ${r.to}`,
        sourcePath: r.from,
        destinationUrl: r.to,
        statusCode: String(r.statusCode),
        hitCount: 0,
      })
      written++
    }
    return { ok: true, written }
  },
})

export const redirectOps = [applyRedirectsOp]
