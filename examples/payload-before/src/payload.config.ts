import path from 'path'
import { fileURLToPath } from 'url'

import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import sharp from 'sharp'

import { Users } from './collections/Users'
import { Media } from './collections/Media'
import { Pages } from './collections/Pages'
import { Posts } from './collections/Posts'
import { seed } from './seed'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

// A small, conventional Payload v3 config: schema-as-TypeScript collections, a
// Lexical rich-text editor, SQLite (libsql) for the homelab-friendly single-file
// store, and sharp for the media pipeline. This is exactly the surface the
// TanStack CMS migration reads from — collections, fields, blocks, upload.
export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: { baseDir: path.resolve(dirname) },
  },
  collections: [Pages, Posts, Media, Users],
  editor: lexicalEditor(),
  onInit: async (payload) => {
    await seed(payload)
  },
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: sqliteAdapter({
    client: {
      url: process.env.DATABASE_URI || 'file:./payload.db',
    },
    // Use migrations (pnpm migrate), not interactive dev schema-push — the push
    // prompt hangs in non-TTY contexts like `payload run` seed scripts.
    push: false,
  }),
  sharp,
})
