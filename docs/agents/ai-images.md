---
title: Media & AI Images
id: ai-images
order: 5
description: "Upload, browse, and render images in TanStack CMS, and generate or edit them with an app-supplied @tanstack/ai image adapter."
keywords:
  - tanstack cms
  - media library
  - ai images
  - imageAdapter
  - uploadImage
  - aiImage
  - MediaImg
  - image transforms
---

Every `image` field, whether on a collection or inside a block, stores a plain URL string: `/api/media/<id>` for uploaded media, or an external `https://` URL. The editor gives each image field upload, a media library, and (when an image model is configured) AI generation and editing.

Where the bytes and metadata live (local disk, S3, R2) is covered in [Storage & Media](../architecture/storage#media-adapters).

## Uploading Images

- **In the editor**, the image field's **Upload** button sends the file to the `uploadImage` server function.
- **Over HTTP**, `POST /api/media` accepts `multipart/form-data` with a `file` field (plus an optional `alt`), or a raw image body. It returns `{ result: MediaItem }` with status 201.

```bash
curl -X POST https://cms.example.com/api/media \
  -H "Authorization: Bearer $CMS_API_KEY" \
  -F "file=@cover.png" \
  -F "alt=Server rack with amber lights"
```

Both require the `media.upload` permission and apply the same checks: the file type is detected from its bytes (PNG, JPEG, GIF, WebP, AVIF, or SVG), the size must be under `uploads.maxBytes` (10 MiB by default), SVGs are sanitized (or rejected with `uploads.allowSvg: false`), and the `upload` rate limit applies.

Media URLs never include a file extension (`/api/media/3f9a1c20-…`), so requests always reach the CMS media route rather than a static-file handler, and switching media adapters never rewrites document content.

## The Media Library

The image field's **Media library** button shows previously uploaded and generated images. Click one to use it, or delete images you no longer need. Deleting an image that documents (or pending changes) still reference fails with `CONFLICT`; the library tells you how many documents use it and asks before forcing the delete.

Each media item stores its filename, MIME type, size, dimensions, and **alt text**. Uploads accept `alt`, and AI-generated images get the prompt as their initial alt text. These server functions, exported from `@tanstack/cms-api/start`, manage the library from your own UI:

| Function | Permission | Description |
| --- | --- | --- |
| `listUploadedMedia({ data: { limit?, offset? } })` | `content.read` | Paginated media items, newest first |
| `uploadImage({ data: { dataUrl, filename?, alt? } })` | `media.upload` | Upload a base64 data URL; returns `{ url, item }` |
| `updateUploadedMedia({ data: { urlOrId, alt?, filename? } })` | `media.upload` | Edit alt text or filename |
| `getUploadedMedia({ data: { urlOrId } })` | `content.read` | One media item, or `null` |
| `getMediaUsage({ data: { urlOrId } })` | `content.read` | Documents that reference the image |
| `deleteUploadedMedia({ data: { urlOrId, force? } })` | `media.delete` | Delete; fails while in use unless `force` |

## Rendering Images

`MediaImg` from `@tanstack/cms-ui-react` renders stored media. In production it is a plain, server-rendered `<img>` with a responsive `srcSet` of resized variants (`?w=<width>&format=auto`) for `/api/media/` URLs:

```tsx validate=type
import { MediaImg } from '@tanstack/cms-ui-react'

export function Cover({ src, alt }: { src: string; alt: string }) {
  return (
    <MediaImg
      src={src}
      alt={alt}
      width={640}
      priority
      className="aspect-[16/10] w-full rounded-lg object-cover"
    />
  )
}
```

`width` caps the generated `srcSet` and sets a default `sizes`; `priority` loads above-the-fold images eagerly. Resizing and re-encoding (`?w=`, `?format=webp|avif|jpeg|png|auto`) need the optional `sharp` package on the server; without it the original image is served. Under the Vite dev server, `MediaImg` fetches the bytes and shows a blob URL instead, because Vite mishandles image requests to API routes.

## Generating and Editing Images with AI

AI images use the image adapter your app passes to `defineCms({ ai: { imageAdapter } })`. There is no built-in provider: any `@tanstack/ai` image adapter works, and to support editing an existing image it must accept an input image.

```ts
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections,
  blockTypes,
  ai: {
    imageAdapter: async () => {
      if (!process.env.GEMINI_API_KEY) return null
      const { geminiImage } = await import('@tanstack/ai-gemini')
      return geminiImage('gemini-3.1-flash-image')
    },
  },
})
```

The factory runs on the server only; returning `null` means "not configured". Without an image adapter, the AI image controls are hidden and `aiImage` fails with `NOT_CONFIGURED`. See [Configuring AI Models](./content-agent#configuring-ai-models).

The `aiImage` server function (from `@tanstack/cms-api/start`) takes an instruction and an optional source image. It requires `media.upload` and `agent.use`, and counts against the `ai` rate limit.

- **Generate**: without `src`, the instruction is the text-to-image prompt.
- **Edit**: with `src` (a stored `/api/media/<id>` URL), the current image bytes and the instruction are sent together, for example "make it sunset and add mist over the hills".

```ts
import { aiImage } from '@tanstack/cms-api/start'

const { url } = await aiImage({
  data: {
    src: '/api/media/8c74a2…',
    instruction: 'Make it sunset and add mist over the hills',
  },
})
```

Editing is non-destructive: the result is saved as a **new** media item, and the original stays in the library. In the document editor, the result is shown as a proposal with **Approve** and **Discard** buttons before the field changes; in the on-page editor, the new image goes into the inline image control. Either way, nothing is saved until the document is, and saving follows the [review workflow](./review-queue).

## Next Steps

- [Storage & Media](../architecture/storage) - Local disk, S3, and R2 media adapters, transforms, and backups
- [On-Page Visual & AI Editor](./on-page-editor) - Generate and edit images on the rendered page
- [Conversational Content Agent](./content-agent) - Configure the text model
