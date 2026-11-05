import { z } from 'zod'
import { defineCms, defineCollection, defineOp } from '@tanstack/cms-core'
import {
  queryDocumentSummaries,
  queryDocuments,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'

export function registerDocumentationKbCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: () => ({ id: 'docs-editor', name: 'Docs Editor', role: 'admin' }),
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    theme: {
      name: 'Acme SDK Docs',
      variant: 'docs',
    },
    collections: [
      defineCollection({
        name: 'docPage',
        label: 'Documentation Pages',
        titleField: 'title',
        bodyField: 'body',
        path: (doc, id) =>
          `/docs/${String(doc.version ?? 'v2')}/${String(doc.slug ?? id)}`,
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
    ops: [
      defineOp({
        name: 'getDocsNavTree',
        method: 'GET',
        access: 'public',
        description:
          'Build the hierarchical sidebar navigation tree for a specific product release version.',
        input: z.object({ version: z.enum(['v1', 'v2']) }),
        run: async (input) => {
          const res = await queryDocuments({
            collection: 'docPage',
            where: { version: input.version },
            publishedOnly: true,
            limit: 200,
          })
          const sections = new Map<
            string,
            Array<{ id: string; title: string; slug: string; order: number }>
          >()
          for (const row of res.items) {
            const sec = String(row.doc.section ?? 'getting-started')
            const list = sections.get(sec) ?? []
            list.push({
              id: row.id,
              title: String(row.doc.title),
              slug: String(row.doc.slug ?? row.id),
              order: Number(row.doc.order ?? 1),
            })
            sections.set(sec, list)
          }
          return Array.from(sections.entries()).map(([section, items]) => ({
            section,
            items: items.sort((a, b) => a.order - b.order),
          }))
        },
      }),
      defineOp({
        name: 'searchVersionedDocs',
        method: 'GET',
        access: 'public',
        description:
          'Search documentation across all product versions or scoped to a single release version.',
        input: z.object({
          query: z.string().min(1),
          version: z.enum(['v1', 'v2']).optional(),
        }),
        run: async (input) => {
          const summary = await queryDocumentSummaries({
            collection: 'docPage',
            search: input.query,
            columns: ['title', 'version', 'section', 'deprecatedInV2'],
          })
          const items = input.version
            ? summary.items.filter((i) => i.values?.version === input.version)
            : summary.items
          return { total: items.length, items }
        },
      }),
    ],
    blockTypes: [],
    auth,
  })
}
