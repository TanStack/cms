import { defineCollection } from 'astro:content'
import { docsLoader } from '@astrojs/starlight/loaders'
import { docsSchema } from '@astrojs/starlight/schema'

// The standard Starlight content collection: Markdown/MDX files under
// src/content/docs, validated against Starlight's frontmatter schema
// (title, description, sidebar, draft, …). This is exactly what the migration
// reads to produce the TanStack CMS `page` collection.
export const collections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
}
