import { z } from 'zod'
import { defineOp } from '@tanstack/cms-core'
import { summarizeEvacuation } from './summarize.ts'

/** Op name for the import preview; the wizard calls it through `callOp`. */
export const WP_IMPORT_PREVIEW_OP = 'compatWpImportPreview'

const previewInput = z.object({
  /** WXR XML content (the contents of an exported WordPress file). */
  wxr: z.string().min(1).optional(),
  /** A live WordPress site URL to crawl over the REST API. */
  url: z.string().url().optional(),
})

/**
 * A side-effect-free preview of a WordPress import: parse (WXR) or crawl (REST),
 * infer collections, and compile redirects, then summarize. Media bytes are
 * never downloaded or rehosted (`loadMediaBytes` returns null), so running a
 * preview writes nothing — it only tells a migrating team what they would get.
 */
export const wpImportPreviewOp = defineOp({
  name: WP_IMPORT_PREVIEW_OP,
  method: 'POST',
  access: 'settings.manage',
  description:
    'Dry-run a WordPress import (WXR content or a site URL) and summarize what it would produce.',
  input: previewInput,
  run: async (input) => {
    if (!input.wxr && !input.url) {
      throw new Error('Provide WXR content or a WordPress site URL.')
    }
    // Loaded lazily inside the handler so importing the plugin never pulls the
    // Node-only migration engine into a client bundle or the type graph eagerly.
    const { evacuateWordPress } = await import('@tanstack/cms-migrate-wp')
    const result = await evacuateWordPress({
      ...(input.wxr ? { wxr: input.wxr } : {}),
      ...(input.url ? { url: input.url } : {}),
      target: 'base',
      // Keep the preview read-only: never fetch or persist media bytes.
      loadMediaBytes: async () => null,
    })
    return summarizeEvacuation(result)
  },
})
