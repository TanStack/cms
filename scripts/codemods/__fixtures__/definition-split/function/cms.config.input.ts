import { defineCms, defineCollection } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'

export function registerStarterCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: () => null,
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: [
      defineCollection({
        name: 'item',
        label: 'Items',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      }),
    ],
    blockTypes: [],
    auth,
  })
}
