/**
 * Content model for the Summit Home Services site — the same local-service
 * business as the WordPress build in ../wordpress, modeled natively on TanStack
 * CMS. Marketing pages are block documents; the blog is a flat-body collection;
 * contact submissions and SEO redirects are their own collections.
 */
import {
  defineCmsDefinition,
  defineCollection,
  redirectsCollection,
  seoField,
} from '@tanstack/cms-core/definition'
import { createCompatWpDefinition } from '@tanstack/cms-compat-wp/definition'

// WordPress-compatibility: the "WP Import" wizard plus WP-shaped collections
// (public comments with moderation, a form-submissions inbox, and taxonomy
// terms). Fitting, since this app is the WordPress-vs-TanStack comparison. The
// runtime ops are attached in cms.config.ts from this same object.
export const wpDefinition = createCompatWpDefinition({
  comments: true,
  forms: true,
  taxonomy: true,
})

export const definition = defineCmsDefinition({
  // Admin surface lives under /cms so it never collides with the public
  // clean-URL pages served by the `page` catch-all at the site root.
  admin: { basePath: '/cms' },
  plugins: [wpDefinition],
  collections: [
    // Marketing / brochure pages. `blocks` holds the section stack (hero,
    // feature grids, testimonials, CTA bands). The home page lives at `/`;
    // every other page is its slug (`/services`, `/about`, …), matching the
    // WordPress permalinks.
    defineCollection({
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      publicPrefix: '/',
      path: (doc, id) => (id === 'home' ? '/' : `/${String(doc.slug ?? id)}`),
      admin: { columns: ['slug', 'published'] },
      fields: [
        { name: 'title', label: 'Page Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        { name: 'blocks', label: 'Sections', type: 'blocks' },
        {
          name: 'published',
          label: 'Published',
          type: 'boolean',
          defaultValue: true,
        },
        seoField(),
      ],
    }),

    // Blog posts — flat markdown body, listed at /blog and read at /blog/<slug>.
    defineCollection({
      name: 'post',
      label: 'Blog Posts',
      titleField: 'title',
      summaryField: 'excerpt',
      bylineField: 'author',
      bodyField: 'body',
      schemaType: 'BlogPosting',
      path: (doc, id) => `/blog/${String(doc.slug ?? id)}`,
      admin: { columns: ['category', 'author', 'published'] },
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        {
          name: 'author',
          label: 'Author',
          type: 'text',
          defaultValue: 'Summit Home Services',
        },
        { name: 'body', label: 'Body', type: 'markdown' },
        {
          name: 'category',
          label: 'Category',
          type: 'select',
          options: [
            { value: 'hvac-tips', label: 'HVAC Tips' },
            { value: 'plumbing', label: 'Plumbing' },
            { value: 'seasonal', label: 'Seasonal' },
          ],
        },
        { name: 'publishedAt', label: 'Published Date', type: 'date' },
        {
          name: 'published',
          label: 'Published',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    }),

    // Lead capture — the public contact form writes a document here.
    defineCollection({
      name: 'contactInquiry',
      label: 'Contact Inquiries',
      titleField: 'name',
      admin: { columns: ['email', 'phone'] },
      fields: [
        { name: 'name', label: 'Name', type: 'text', required: true },
        { name: 'email', label: 'Email', type: 'email', required: true },
        { name: 'phone', label: 'Phone', type: 'text' },
        { name: 'message', label: 'Message', type: 'textarea', required: true },
      ],
    }),

    // Old permalinks → new URLs (the page catch-all follows these with a 301).
    redirectsCollection(),
  ],
})
