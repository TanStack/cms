/**
 * Image server functions: upload, and AI generate/edit via TanStack AI +
 * Google Gemini's image model ("Nano Banana"). Editing is in-place: we read
 * the current image bytes, hand them to the model with a text instruction, and
 * save the returned image as a new file.
 *
 * Server-only. Needs GEMINI_API_KEY (or GOOGLE_API_KEY).
 */
import { Buffer } from 'node:buffer'
import { createServerFn } from '@tanstack/react-start'
import { generateImage } from '@tanstack/ai'
import { geminiImage } from '@tanstack/ai-gemini'
import { z } from 'zod'
import { getCmsConfig } from '@tanstack/cms-core'
import { deleteMedia, listMedia, readImage, saveImage } from './media'
import { requireAdmin } from '@tanstack/cms-core/server'

// Gemini 3.1 Flash Image — the GA "Nano Banana", supports image-conditioned
// editing (input image + instruction → edited image).
const IMAGE_MODEL = 'gemini-3.1-flash-image'

function hasKey() {
  return Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)
}

export function hasImageAi(): boolean {
  try {
    const custom = getCmsConfig().ai?.imageAdapter?.()
    return Boolean(custom || hasKey())
  } catch {
    return hasKey()
  }
}

export const listUploadedMedia = createServerFn({ method: 'GET' }).handler(() =>
  listMedia(),
)

export const deleteUploadedMedia = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ urlOrId: z.string() }))
  .handler(async ({ data }) => {
    await requireAdmin()
    return { ok: deleteMedia(data.urlOrId) }
  })

export const uploadImage = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ dataUrl: z.string() }))
  .handler(async ({ data }) => {
    await requireAdmin()
    const match = /^data:(image\/[a-zA-Z+]+);base64,(.+)$/.exec(data.dataUrl)
    if (!match) throw new Error('Expected a base64 image data URL.')
    const [, mime, b64] = match
    const url = saveImage(Buffer.from(b64, 'base64'), mime)
    return { url }
  })

/**
 * Generate a new image from a text prompt, or edit an existing one in place.
 * `src` is a stored media URL; when present the image is edited, otherwise the
 * instruction is used as a text-to-image prompt.
 */
export const aiImage = createServerFn({ method: 'POST' })
  .inputValidator(
    z.object({
      instruction: z.string().min(1),
      src: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    const customAdapter = getCmsConfig().ai?.imageAdapter?.() as
      | ReturnType<typeof geminiImage>
      | undefined
    if (!customAdapter && !hasKey()) {
      throw new Error(
        'Image AI needs a Gemini key. Set GEMINI_API_KEY and restart (see README).',
      )
    }
    const adapter = customAdapter ?? geminiImage(IMAGE_MODEL)

    const existing = data.src ? readImage(data.src) : null
    const prompt = existing
      ? [
          {
            type: 'image' as const,
            source: {
              type: 'data' as const,
              value: existing.bytes.toString('base64'),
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
      throw new Error('The image model did not return image data.')
    }
    const url = saveImage(Buffer.from(image.b64Json, 'base64'), 'image/png')
    return { url }
  })
