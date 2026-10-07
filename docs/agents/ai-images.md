---
title: Media & AI Images
id: ai-images
order: 4
description: "Upload images, generate new images from text prompts, and edit existing images in place using Google Gemini ('Nano Banana') and @tanstack/cms-core's media pipeline."
keywords:
  - tanstack cms
  - ai images
  - gemini image
  - nano banana
  - uploadImage
  - aiImage
  - saveImage
  - readImage
  - MediaImg
---

`@tanstack/cms-core` includes a self-contained media pipeline and AI image studio powered by `@tanstack/ai` and `@tanstack/ai-gemini` (`gemini-3.1-flash-image`, "Nano Banana").

Every `'image'` field — whether on a collection (`post.hero`, `page.hero`) or inside a block (`hero.image`, `image.image`) — stores a plain URL string (`/api/media/<uuid>` or an external `https://` URL) and gets upload, text-to-image generation, and in-place AI image editing automatically.

## 1. How Media Storage Works (`server/media.ts`)

Uploaded and AI-generated images are stored on disk under `<dataDir>/uploads/<uuid>.<ext>` (where `dataDir` defaults to `./.data`) and served through `/api/media/$name`.

### Why Stored URLs Have No File Extension

`saveImage(bytes)` returns `/api/media/<uuid>` **without** a `.png` or `.jpg` extension:

- Vite and Nitro intercept requests matching `*.png`, `*.jpg`, `*.webp`, or `*.gif` as static asset lookups before they reach TanStack Start API routes.
- Keeping the URL extensionless (`/api/media/3f9a1c20-...`) guarantees the request hits `routes/api.media.$name.ts`.
- On write, `saveImage()` sniffs the magic bytes of the buffer (`png`, `jpg`, `gif`, `webp`, `avif`, `svg`) and writes `<uuid>.<ext>` to `.data/uploads/`.
- On read, `readImage(urlOrId)` validates that the ID is a strict UUID (`/^[a-f0-9-]+$/i`, preventing path traversal), finds the matching `<uuid>.<ext>` file in `.data/uploads/`, and serves it with `Content-Type: image/<type>` and `Cache-Control: public, max-age=31536000, immutable`.

```typescript
import { deleteMedia, listMedia, readImage, saveImage } from '@tanstack/cms-core/server'

// Save a Buffer and get back "/api/media/<uuid>"
const url = saveImage(pngBuffer)

// Read back { bytes: Buffer, mime: string } | null
const file = readImage(url)

// List all uploaded media items ({ id, url, filename, ext, mime, sizeBytes, createdAt })
const items = listMedia()

// Delete a stored media item by URL or UUID
deleteMedia(url)
```

## 2. Rendering Images (`MediaImg`)

In the Vite dev server, direct `<img src="/api/media/...">` tags can be mishandled by Vite's HTML/image request pipeline, whereas a standard `fetch('/api/media/...')` returns the binary response cleanly in both dev and production.

`MediaImg` (`packages/core/src/lib/media-img.tsx`) fetches the URL as a `Blob`, wraps it in `URL.createObjectURL(blob)`, revokes the object URL on cleanup, and renders a standard `<img>`:

```tsx
import { MediaImg } from '@tanstack/cms-core'

export function Thumbnail({ src }: { src: string }) {
  return (
    <MediaImg
      src={src}
      alt="Article cover"
      className="aspect-[16/10] w-full rounded-lg object-cover"
    />
  )
}
```

## 3. Uploading & Browsing Images (`uploadImage`, `listUploadedMedia`, `deleteUploadedMedia`)

The `uploadImage` server function accepts a base64 `data:image/...;base64,...` data URL from a browser `FileReader`, enforces `requireAdmin()`, decodes the bytes, saves the file via `saveImage()`, and returns `{ url }`:

```typescript
import {
  deleteUploadedMedia,
  listUploadedMedia,
  uploadImage,
} from '@tanstack/cms-core/server'

const { url } = await uploadImage({
  data: { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg...' },
})
// url → "/api/media/8c74a2..."

// List all uploaded media from the client or server
const mediaLibrary = await listUploadedMedia()

// Delete an uploaded image from the library
await deleteUploadedMedia({ data: { urlOrId: url } })
```

In `/edit/$collection/$id`, every `'image'` field (`ImageField`) includes a **Media Library** button alongside **Upload** and **Generate with AI**, allowing editors to browse previously uploaded/generated images in `<dataDir>/uploads/`, select an existing asset with one click, or delete unused files.

## 4. Generating & Editing Images with Gemini (`aiImage`)

The `aiImage` server function (`packages/core/src/server/images.ts`) uses `generateImage()` from `@tanstack/ai` and `geminiImage('gemini-3.1-flash-image')` from `@tanstack/ai-gemini`.

Set `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) in `.env.local`:

```bash
GEMINI_API_KEY=your-gemini-api-key
```

### Mode A: Text-to-Image Generation (no `src` passed)

When an image field is empty (or `src` is omitted), `aiImage` passes your `instruction` directly as a text prompt:

```typescript
import { aiImage } from '@tanstack/cms-core/server'

const { url } = await aiImage({
  data: {
    instruction: 'A cozy homelab server rack with warm amber LEDs, isometric illustration',
  },
})
```

### Mode B: In-Place Image Editing (`src` passed)

When `src` points to an existing stored image (`/api/media/<uuid>`), `aiImage` reads the existing bytes with `readImage(src)` and sends a multimodal prompt array (`[imagePart, textPart]`) to `gemini-3.1-flash-image`:

```typescript
import { aiImage } from '@tanstack/cms-core/server'

const { url } = await aiImage({
  data: {
    src: '/api/media/8c74a2...',
    instruction: 'Make it sunset and add mist over the hills',
  },
})
```

Because `saveImage()` writes the edited result to a **new** UUID (`/api/media/<new-uuid>`), the original image remains intact on disk. Both the admin `ImageField` and the on-page editor preview the proposed image alongside **Approve** and **Discard** buttons before updating the document field.

## Next Steps

- [On-Page Visual & AI Editor](./on-page-editor) - Generate and edit block and hero images directly on `/p/$id` and `/post/$id`
- [Storage & Persistence](../architecture/storage) - Configure `dataDir` or swap `server/media.ts` for S3 / Cloudflare R2
