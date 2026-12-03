/**
 * The runtime half of the Payload → TanStack CMS port: the block palette, AI
 * adapters, migrated seed documents, and theme. The content model is in
 * ./cms.definition.ts.
 */
import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { seedDocuments } from './seed-data'
import { definition } from './cms.definition'

// Payload `pages.layout` blocks → the core block palette. Field mapping per
// block: Payload `upload` image → core `image`; the richText block's Lexical
// `content` → a `markdown` field. `required` mirrors the Payload block fields.
const blockTypes = [
  defineBlock({
    type: 'hero',
    label: 'Hero',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text', required: true },
      { name: 'subheading', label: 'Subheading', type: 'text' },
      { name: 'image', label: 'Background image', type: 'image' },
    ],
  }),
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [
      {
        name: 'markdown',
        label: 'Text (markdown)',
        type: 'markdown',
        required: true,
      },
    ],
  }),
  defineBlock({
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image', required: true },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  }),
  defineBlock({
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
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
  // Payload ships only an admin panel (no public frontend), so give the public
  // site a clean, minimal, Payload-brand look: near-black on white.
  theme: {
    name: 'Payload Showcase',
    tagline: 'A minimal headless CMS for content creators',
    variant: 'blog',
    footer: '© Payload Showcase — migrated from Payload to TanStack CMS.',
    tokens: {
      fg: '#1a1a1a',
      heading: '#000000',
      muted: '#666666',
      border: '#e5e5e5',
      accent: '#111111',
      'accent-fg': '#ffffff',
      'accent-soft': '#f4f4f5',
      'page-width': '72rem',
      'content-width': '42rem',
      radius: '0.5rem',
    },
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
