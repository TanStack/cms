/**
 * The runtime half of the Astro Starlight → TanStack CMS port: the block
 * palette, AI adapters, migrated seed documents, and theme. The content model
 * is in ./cms.definition.ts.
 */
import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { seedDocuments } from './seed-data'
import { definition } from './cms.definition'

// A docs body is Markdown, so the palette needs only the `richText` block (the
// UI renderer already handles it). Add more block types (+ a renderer) only
// if you decompose bodies into something richer than one Markdown blob.
const blockTypes = [
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
  }),
]

/**
 * AI models: Claude for text, Gemini ("Nano Banana") for images, each enabled
 * by its API key. Loaded with `import()` on the server only, so the provider
 * SDKs stay out of the browser bundle. Swap in any `@tanstack/ai` adapter.
 */
const ai = {
  textAdapter: async () => {
    if (!process.env.ANTHROPIC_API_KEY) return null
    const { anthropicText } = await import('@tanstack/ai-anthropic')
    return anthropicText('claude-sonnet-4-6')
  },
  imageAdapter: async () => {
    if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) return null
    const { geminiImage } = await import('@tanstack/ai-gemini')
    return geminiImage('gemini-3.1-flash-image')
  },
}

export const cms = defineCms(definition, {
  storage: createPgliteStorage,
  blockTypes,
  ai,
  seed: { documents: seedDocuments },
  // Skin the public site like the Astro Starlight docs it was migrated from:
  // sidebar nav tree + article, Starlight's blue accent and system font.
  theme: {
    name: 'Acme Docs',
    tagline: 'Documentation for the Acme widget toolkit.',
    variant: 'docs',
    footer: '© Acme — migrated from Astro Starlight to TanStack CMS.',
    tokens: {
      fg: '#353841',
      heading: '#1c2024',
      muted: '#6b7280',
      border: '#e6e8eb',
      accent: '#3b5bff',
      'accent-soft': '#eef2ff',
      'page-width': '78rem',
      'content-width': '45rem',
    },
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
