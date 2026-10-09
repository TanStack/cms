/**
 * Media server functions: library listing, upload, metadata edits, delete,
 * and AI generate/edit via TanStack AI. Editing is non-destructive: the
 * current bytes go to the image model with an instruction and the result is
 * saved as a new media item.
 *
 * Server-only.
 */
import { Buffer } from 'node:buffer'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { generateImage } from '@tanstack/ai'
import { z } from 'zod'
import { getCmsConfig } from '@tanstack/cms-core'
import {
  CmsError,
  DEFAULT_MAX_UPLOAD_BYTES,
  assertTrustedOrigin,
  rateLimit,
  deleteMediaItem,
  findMediaUsage,
  listMediaItems,
  readMedia,
  requirePermission,
  saveMedia,
  updateMediaItem,
} from '@tanstack/cms-core/server'
import type { Permission } from '@tanstack/cms-core'
import type { RateLimitBucket } from '@tanstack/cms-core/server'

import { requireImageAdapter } from './ai'

/** Origin check, permission, and (optionally) a rate limit for a mutating server fn. */
async function guardWrite(permission: Permission, bucket?: RateLimitBucket) {
  const request = getRequest()
  assertTrustedOrigin(request)
  const session = await requirePermission(permission, request)
  if (bucket) await rateLimit(bucket, request, session)
}

function maxUploadBytes(): number {
  return getCmsConfig().uploads?.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES
}

export const listUploadedMedia = createServerFn({ method: 'GET' })
  .validator(
    z
      .object({
        limit: z.coerce.number().int().min(1).max(500).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .optional(),
  )
  .handler(async ({ data }) => {
    await requirePermission('content.read', getRequest())
    return listMediaItems(data ?? {})
  })

export const getMediaUsage = createServerFn({ method: 'GET' })
  .validator(z.object({ urlOrId: z.string() }))
  .handler(async ({ data }) => {
    await requirePermission('content.read', getRequest())
    return findMediaUsage(data.urlOrId)
  })

export const updateUploadedMedia = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      urlOrId: z.string(),
      alt: z.string().max(1000).optional(),
      filename: z.string().max(200).optional(),
    }),
  )
  .handler(async ({ data }) => {
    await guardWrite('media.upload')
    const { urlOrId, ...patch } = data
    return updateMediaItem(urlOrId, patch)
  })

export const deleteUploadedMedia = createServerFn({ method: 'POST' })
  .validator(z.object({ urlOrId: z.string(), force: z.boolean().optional() }))
  .handler(async ({ data }) => {
    await guardWrite('media.delete')
    return { ok: await deleteMediaItem(data.urlOrId, { force: data.force }) }
  })

export const uploadImage = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      dataUrl: z.string(),
      filename: z.string().max(200).optional(),
      alt: z.string().max(1000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    await guardWrite('media.upload', 'upload')
    // base64 inflates by 4/3; reject before decoding oversized payloads
    if (data.dataUrl.length > Math.ceil(maxUploadBytes() * 1.37) + 64) {
      throw new CmsError('Upload is too large.', 'PAYLOAD_TOO_LARGE')
    }
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(
      data.dataUrl,
    )
    if (!match) throw new CmsError('Expected a base64 image data URL.')
    const [, mime, b64] = match
    const item = await saveMedia(
      new Uint8Array(Buffer.from(b64 ?? '', 'base64')),
      {
        hintMime: mime,
        filename: data.filename,
        alt: data.alt,
      },
    )
    return { url: item.url, item }
  })

/**
 * Generate a new image from a text prompt, or edit an existing one.
 * `src` is a stored media URL; when present the image is edited, otherwise the
 * instruction is used as a text-to-image prompt.
 */
export const aiImage = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      instruction: z.string().min(1).max(4000),
      src: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requirePermission('media.upload', getRequest())
    await guardWrite('agent.use', 'ai')
    const adapter = await requireImageAdapter()

    const existing = data.src ? await readMedia(data.src) : null
    const existingBytes =
      existing && !existing.redirect
        ? existing.bytes
        : existing?.redirect
          ? new Uint8Array(await (await fetch(existing.redirect)).arrayBuffer())
          : null
    const prompt =
      existing && existingBytes
        ? [
            {
              type: 'image' as const,
              source: {
                type: 'data' as const,
                value: Buffer.from(existingBytes).toString('base64'),
                mimeType: existing.mime,
              },
            },
            { type: 'text' as const, content: data.instruction },
          ]
        : data.instruction

    // The prompt shape is validated by the model's input modalities at runtime;
    // the editing array isn't expressible in the adapter's static prompt type.
    const result = await generateImage({
      adapter,
      prompt: prompt as never,
    })

    const image = result.images[0]
    if (!image?.b64Json) {
      throw new CmsError(
        'The image model did not return image data.',
        'INTERNAL',
      )
    }
    const item = await saveMedia(
      new Uint8Array(Buffer.from(image.b64Json, 'base64')),
      { hintMime: 'image/png', alt: data.instruction.slice(0, 200) },
    )
    return { url: item.url, item }
  })
