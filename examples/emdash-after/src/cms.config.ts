/**
 * The runtime half of the EmDash → TanStack CMS port: the block palette, AI
 * adapters, migrated seed documents, and theme. The content model is in
 * ./cms.definition.ts.
 */
import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { seedDocuments } from './seed-data'
import { definition } from './cms.definition'

// A migrated EmDash blog body is Markdown, so the page palette needs only the
// `richText` block (the UI renderer already handles it). Add more block types
// (+ a renderer) only to decompose bodies into something richer.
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
  // Skin the public site like the EmDash blog it was migrated from: a clean,
  // minimal post index + article, Inter, EmDash's blue brand.
  theme: {
    name: 'My Blog',
    tagline: 'Thoughts on building for the web',
    variant: 'blog',
    footer: '© My Blog — migrated from EmDash to TanStack CMS.',
    fontLinks: [
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
    ],
    tokens: {
      fg: '#1a1a1a',
      heading: '#1a1a1a',
      muted: '#525252',
      border: '#e5e5e5',
      accent: '#0066cc',
      'accent-soft': '#e6f0fb',
      'font-body': '"Inter", ui-sans-serif, system-ui, sans-serif',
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
