import { z } from 'zod'
import { defineCms, defineOp } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  listAs,
  publicContext,
  queryDocumentSummariesAs,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export function registerDocumentationKbCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: () => ({ id: 'docs-editor', name: 'Docs Editor', role: 'admin' }),
  }

  return defineCms(definition, {
    storage: createPgliteStorage,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    theme: {
      name: 'Acme SDK Docs',
      variant: 'docs',
    },
    ops: [
      defineOp({
        name: 'getDocsNavTree',
        method: 'GET',
        access: 'public',
        description:
          'Build the hierarchical sidebar navigation tree for a specific product release version.',
        input: z.object({ version: z.enum(['v1', 'v2']) }),
        run: async (input) => {
          const res = await listAs(publicContext(), {
            collection: 'docPage',
            where: { version: input.version },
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
          const summary = await queryDocumentSummariesAs(publicContext(), {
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
