import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'docPage',
      label: 'Documentation Pages',
      titleField: 'title',
      bodyField: 'body',
      path: (doc, id) =>
        `/docs/${String(doc.version ?? 'v2')}/${String(doc.slug ?? id)}`,
      // Slugs repeat across releases (v1/install, v2/install), so the
      // version is part of the locator.
      locatorStrategy: {
        name: 'versionedSlug',
        locate: ({ id, doc }) =>
          `${String(doc.version ?? 'v2')}/${typeof doc.slug === 'string' && doc.slug ? doc.slug : id}`,
      },
      fields: [
        { name: 'title', label: 'Page Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        {
          name: 'version',
          label: 'Product Release Version',
          type: 'select',
          options: ['v1', 'v2'],
          defaultValue: 'v2',
        },
        {
          name: 'section',
          label: 'Sidebar Section',
          type: 'select',
          options: ['getting-started', 'guides', 'api-reference'],
          defaultValue: 'getting-started',
        },
        {
          name: 'order',
          label: 'Sidebar Order',
          type: 'number',
          defaultValue: 1,
        },
        {
          name: 'deprecatedInV2',
          label: 'Deprecated in v2',
          type: 'boolean',
          defaultValue: false,
        },
        {
          name: 'body',
          label: 'Markdown Body',
          type: 'richtext',
          required: true,
        },
      ],
    }),
  ],
})
