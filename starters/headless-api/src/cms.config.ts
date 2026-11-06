import { defineCms, defineCollection } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'

export function registerHeadlessCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const role = request.headers.get('x-cms-role')
      if (role) {
        return { id: `actor-${role}`, name: role, role }
      }
      return null
    },
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: [
      defineCollection({
        name: 'contentItem',
        label: 'Content Items',
        titleField: 'title',
        bodyField: 'body',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
          { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
          {
            name: 'channel',
            label: 'Channel',
            type: 'select',
            options: ['web', 'ios', 'android', 'agent'],
            defaultValue: 'web',
          },
          {
            name: 'priority',
            label: 'Priority',
            type: 'number',
            defaultValue: 1,
          },
          { name: 'body', label: 'Body', type: 'richtext' },
        ],
      }),
    ],
    blockTypes: [],
    auth,
  })
}
