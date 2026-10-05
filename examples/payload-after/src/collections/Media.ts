import type { CollectionConfig } from 'payload'

// Upload collection → maps to TanStack CMS image fields + the media pipeline
// (packages/core/src/server/media.ts). Payload stores an uploaded file and its
// metadata; the migration re-homes the bytes and rewrites references to the
// core's `/api/media/<id>` URLs.
export const Media: CollectionConfig = {
  slug: 'media',
  access: {
    read: () => true,
  },
  upload: true,
  fields: [
    {
      name: 'alt',
      type: 'text',
    },
  ],
}
