/**
 * This app's content model. Everything app-specific about the CMS lives here;
 * the engine, admin UI, and routes all come from `@tanstack/cms-core`.
 *
 * `defineCms` registers this config in the core registry. Importing this module
 * (from `router.tsx`) runs `defineCms` before any route loader or server
 * function reads the config, so the engine always sees the blog's collections
 * and block palette.
 */
import {
  defineBlock,
  defineCms,
  defineCollection,
  redirectsCollection,
  seoField,
} from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import type { SeedStore } from '@tanstack/cms-core'

/** The block palette for `blocks` fields. Each block is a named field group. */
const blockTypes = [
  defineBlock({
    type: 'hero',
    label: 'Hero',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'subheading', label: 'Subheading', type: 'text' },
      { name: 'image', label: 'Background image', type: 'image' },
    ],
  }),
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
  }),
  defineBlock({
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image' },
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
  defineBlock({
    type: 'callout',
    label: 'Callout',
    fields: [
      {
        name: 'tone',
        label: 'Tone',
        type: 'select',
        options: ['note', 'tip', 'important', 'warning', 'caution'],
      },
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'markdown', label: 'Body (markdown)', type: 'markdown' },
    ],
  }),
  defineBlock({
    type: 'code',
    label: 'Code block',
    fields: [
      { name: 'language', label: 'Language', type: 'text' },
      { name: 'filename', label: 'Filename', type: 'text' },
      { name: 'code', label: 'Code', type: 'textarea' },
    ],
  }),
]

const collections = [
  defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    imageField: 'hero',
    path: (doc, id) => (doc.slug === '/' ? '/' : `/p/${id}`),
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
      seoField(),
    ],
  }),
  defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    summaryField: 'excerpt',
    bylineField: 'author',
    bodyField: 'body',
    dateField: 'publishedDate',
    schemaType: 'BlogPosting',
    path: (_doc, id) => `/post/${id}`,
    admin: { columns: ['author', 'category'] },
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'author', label: 'Author', type: 'text' },
      {
        name: 'category',
        label: 'Category',
        type: 'select',
        options: ['announcement', 'tutorial', 'architecture', 'release'],
      },
      {
        name: 'tags',
        label: 'Tags',
        type: 'multiselect',
        options: ['tanstack', 'sqlite', 'mcp', 'ai', 'migrations'],
      },
      { name: 'publishedDate', label: 'Published date', type: 'date' },
      {
        name: 'relatedPosts',
        label: 'Related posts',
        type: 'relation',
        collection: 'post',
        many: true,
      },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'markdown' },
      { name: 'published', label: 'Published', type: 'boolean' },
      {
        name: 'featured',
        label: 'Featured on home',
        type: 'boolean',
        description: 'Only editors and admins can feature a post.',
        access: { write: ['admin', 'editor'] },
      },
      {
        name: 'editorNotes',
        label: 'Editor notes',
        type: 'text',
        access: { read: ['admin', 'editor'] },
      },
      seoField(),
    ],
  }),
  redirectsCollection(),
]

/** Content written on first run when `.data/cms.db` does not yet exist. */
const seed: SeedStore = {
  documents: {
    page: {
      home: {
        title: 'Welcome',
        slug: '/',
        hero: '',
        blocks: [
          {
            _type: 'hero',
            heading: 'Welcome',
            subheading: 'Edit this page — or ask the agent to.',
            image: '',
          },
          {
            _type: 'richText',
            markdown:
              'This is the home page. Content is built from **blocks** you can reorder, edit, and let an agent rewrite in place.',
          },
        ],
        published: true,
      },
      about: {
        title: 'About us',
        slug: '/about',
        hero: '',
        blocks: [
          {
            _type: 'richText',
            markdown: 'A short, boring about page waiting for a rewrite.',
          },
        ],
        published: false,
      },
    },
    post: {
      'hello-world': {
        title: 'Hello world',
        author: 'Jane',
        category: 'announcement',
        tags: ['tanstack', 'sqlite', 'mcp'],
        publishedDate: '2026-10-07',
        relatedPosts: [],
        excerpt: 'Our first post.',
        body: 'There is not much here yet.',
        published: true,
      },
    },
  },
}

/**
 * Pluggable authorization: `createMockAuth()` provides a cookie-backed role
 * switcher dialog (guest, customer, viewer, author, editor, admin) for this
 * example. It signs no one in under `NODE_ENV=production`.
 *
 * In production, pass your own `auth: { getUser: async ({ request }) => ... }`
 * backed by Better Auth, Google OAuth, Clerk, etc.
 */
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

export const cms = defineCms({
  collections,
  blockTypes,
  ai,
  seed,
  i18n: {
    locales: [
      { code: 'en', label: 'English' },
      { code: 'es', label: 'Español' },
    ],
  },
  auth: createMockAuth(),
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
