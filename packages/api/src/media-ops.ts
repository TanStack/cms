/**
 * Media operations: library listing, upload, metadata edits, delete, and AI
 * generate/edit via TanStack AI. Editing is non-destructive: the current
 * bytes go to the image model with an instruction and the result is saved as
 * a new media item.
 *
 * Server-only.
 */
import { Buffer } from 'node:buffer'
import { z } from 'zod'
import { getCmsConfig } from '@tanstack/cms-core'
import {
  CmsError,
  DEFAULT_MAX_UPLOAD_BYTES,
  canReadCollection,
  canReadDocument,
  deleteMediaItem,
  findMediaUsage,
  getAs,
  getMediaItem,
  listMediaItems,
  rateLimit,
  readMedia,
  readDocumentWithPendingAs,
  redactFor,
  requirePermission,
  saveMedia,
  systemContext,
  updateMediaItem,
} from '@tanstack/cms-core/server'
import { loadTanstackAi } from './ai'
import { requireImageAdapter } from './ai'
import {
  maybeMediaItemOutput,
  mediaItemOutput,
  mediaListOutput,
  okOutput,
  uploadOutput,
} from './outputs'
import type { CmsOpContext } from '@tanstack/cms-core'
import type { AccessContext } from '@tanstack/cms-core/server'

/** Usage rows, checked against the caller's context below. */
const USAGE_READ = systemContext('media usage: checked by the op')

async function readableMediaUsage(
  urlOrId: string,
  access: AccessContext,
  session: CmsOpContext['session'],
) {
  const usage = await findMediaUsage(urlOrId)
  const media = await getMediaItem(urlOrId, session)
  const needle = media?.url ?? urlOrId
  return (
    await Promise.all(
      usage
        .filter((item) => canReadCollection(access, item.collection))
        .map(async (item) => {
          const live =
            (
              await getAs(USAGE_READ, {
                collection: item.collection,
                id: item.id,
                staged: false,
                populate: false,
              })
            )?.doc ?? null
          const pending = await readDocumentWithPendingAs(
            USAGE_READ,
            item.collection,
            item.id,
          )
          for (const doc of [live, pending.doc]) {
            if (
              !doc ||
              !canReadDocument(access, item.collection, {
                id: item.id,
                published: false,
                doc,
              })
            )
              continue
            if (
              JSON.stringify(redactFor(access, item.collection, doc)).includes(
                needle,
              )
            )
              return item
          }
          return null
        }),
    )
  ).filter((item) => item !== null)
}

function maxUploadBytes(): number {
  return getCmsConfig().uploads?.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES
}

const mediaKind = z.enum(['image', 'video', 'audio', 'doc'])
const listMediaInput = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    search: z.string().max(200).optional(),
    kind: mediaKind.optional(),
  })
  .default({})
const mediaUsageInput = z.object({ urlOrId: z.string() })
const mediaTags = z.array(z.string().max(50)).max(50)
const updateMediaInput = z.object({
  urlOrId: z.string(),
  alt: z.string().max(1000).optional(),
  filename: z.string().max(200).optional(),
  caption: z.string().max(1000).optional(),
  credit: z.string().max(500).optional(),
  description: z.string().max(5000).optional(),
  tags: mediaTags.optional(),
})
const deleteMediaInput = z.object({
  urlOrId: z.string(),
  force: z.boolean().optional(),
})
const uploadImageInput = z.object({
  dataUrl: z.string(),
  filename: z.string().max(200).optional(),
  alt: z.string().max(1000).optional(),
  caption: z.string().max(1000).optional(),
  credit: z.string().max(500).optional(),
  description: z.string().max(5000).optional(),
  tags: mediaTags.optional(),
})
const uploadMediaInput = uploadImageInput
const aiImageInput = z.object({
  instruction: z.string().min(1).max(4000),
  src: z.string().optional(),
})

export const mediaOps = {
  listUploadedMedia: {
    method: 'GET',
    access: 'content.read',
    description: 'List the media library, newest first.',
    input: listMediaInput,
    output: mediaListOutput,
    run: async (input: z.infer<typeof listMediaInput>, ctx: CmsOpContext) =>
      listMediaItems({ ...input, session: ctx.session }),
  },

  getUploadedMedia: {
    method: 'GET',
    access: 'content.read',
    description: 'One media item by URL or id, or null.',
    input: mediaUsageInput,
    output: maybeMediaItemOutput,
    run: async (input: z.infer<typeof mediaUsageInput>, ctx: CmsOpContext) =>
      getMediaItem(input.urlOrId, ctx.session),
  },

  getMediaUsage: {
    method: 'GET',
    access: 'content.read',
    description: 'Documents that reference a media item.',
    input: mediaUsageInput,
    run: async (input: z.infer<typeof mediaUsageInput>, ctx: CmsOpContext) =>
      readableMediaUsage(input.urlOrId, ctx.access, ctx.session),
  },

  updateUploadedMedia: {
    method: 'POST',
    access: 'media.upload',
    description: "Edit a media item's alt text or filename.",
    input: updateMediaInput,
    output: mediaItemOutput,
    run: async (input: z.infer<typeof updateMediaInput>, ctx: CmsOpContext) => {
      const { urlOrId, ...patch } = input
      return updateMediaItem(urlOrId, patch, ctx.session)
    },
  },

  deleteUploadedMedia: {
    method: 'POST',
    access: 'media.delete',
    description:
      'Delete a media item. Fails while documents use it unless `force`.',
    input: deleteMediaInput,
    output: okOutput,
    run: async (input: z.infer<typeof deleteMediaInput>, ctx: CmsOpContext) => {
      try {
        return {
          ok: await deleteMediaItem(input.urlOrId, {
            force: input.force,
            session: ctx.session,
          }),
        }
      } catch (error) {
        if (error instanceof CmsError && error.code === 'CONFLICT')
          throw new CmsError('Media is still in use.', 'CONFLICT', {
            usage: await readableMediaUsage(
              input.urlOrId,
              ctx.access,
              ctx.session,
            ),
          })
        throw error
      }
    },
  },

  uploadImage: {
    method: 'POST',
    access: 'media.upload',
    description:
      'Upload a file (image, video, audio, PDF, or document) as a base64 data URL. For large files prefer multipart `POST /api/media`.',
    input: uploadImageInput,
    output: uploadOutput,
    run: async (input: z.infer<typeof uploadImageInput>, ctx: CmsOpContext) => {
      await rateLimit('upload', ctx.request, ctx.session)
      // base64 inflates by 4/3; reject before decoding oversized payloads
      if (input.dataUrl.length > Math.ceil(maxUploadBytes() * 1.37) + 64) {
        throw new CmsError('Upload is too large.', 'PAYLOAD_TOO_LARGE')
      }
      const match =
        /^data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+)?;base64,(.+)$/.exec(
          input.dataUrl,
        )
      if (!match) throw new CmsError('Expected a base64 data URL.')
      const [, mime, b64] = match
      const item = await saveMedia(
        new Uint8Array(Buffer.from(b64 ?? '', 'base64')),
        {
          hintMime: mime,
          filename: input.filename,
          alt: input.alt,
          caption: input.caption,
          credit: input.credit,
          description: input.description,
          tags: input.tags,
          session: ctx.session,
        },
      )
      return { url: item.url, item }
    },
  },

  uploadMedia: {
    method: 'POST',
    access: 'media.upload',
    description:
      'Upload an image or video as a base64 data URL. For large files prefer multipart `POST /api/media`.',
    input: uploadMediaInput,
    output: uploadOutput,
    run: async (input: z.infer<typeof uploadMediaInput>, ctx: CmsOpContext) => {
      await rateLimit('upload', ctx.request, ctx.session)
      // base64 inflates by 4/3; reject before decoding oversized payloads
      if (input.dataUrl.length > Math.ceil(maxUploadBytes() * 1.37) + 64) {
        throw new CmsError('Upload is too large.', 'PAYLOAD_TOO_LARGE')
      }
      const match =
        /^data:((?:image|video)\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(
          input.dataUrl,
        )
      if (!match)
        throw new CmsError('Expected a base64 image or video data URL.')
      const [, mime, b64] = match
      const item = await saveMedia(
        new Uint8Array(Buffer.from(b64 ?? '', 'base64')),
        {
          hintMime: mime,
          filename: input.filename,
          alt: input.alt,
          session: ctx.session,
        },
      )
      return { url: item.url, item }
    },
  },

  aiImage: {
    method: 'POST',
    access: 'agent.use',
    description:
      'Generate an image from a prompt, or edit the stored image at `src`. Saves the result as a new media item.',
    input: aiImageInput,
    run: async (input: z.infer<typeof aiImageInput>, ctx: CmsOpContext) => {
      await requirePermission('media.upload', ctx.session)
      const adapter = await requireImageAdapter()
      const { generateImage } = await loadTanstackAi()

      const existing = input.src
        ? await readMedia(input.src, {}, { session: ctx.session })
        : null
      const existingBytes =
        existing && !existing.redirect
          ? existing.bytes
          : existing?.redirect
            ? new Uint8Array(
                await (await fetch(existing.redirect)).arrayBuffer(),
              )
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
              { type: 'text' as const, content: input.instruction },
            ]
          : input.instruction

      // The prompt shape is validated by the model's input modalities at runtime;
      // the editing array isn't expressible in the adapter's static prompt type.
      const result = await generateImage({ adapter, prompt: prompt as never })

      const image = result.images[0]
      if (!image?.b64Json) {
        throw new CmsError(
          'The image model did not return image data.',
          'INTERNAL',
        )
      }
      const item = await saveMedia(
        new Uint8Array(Buffer.from(image.b64Json, 'base64')),
        {
          hintMime: 'image/png',
          alt: input.instruction.slice(0, 200),
          session: ctx.session,
        },
      )
      return { url: item.url, item }
    },
  },
} as const
