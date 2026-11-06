import { defineCms } from '@tanstack/cms-core'
import type { CmsEventAlias, CmsWebhook } from '@tanstack/cms-core'

const purge: CmsWebhook = {
  url: 'https://cdn.example.com/purge',
  events: ['publish', 'unpublish', 'delete'],
}

const names: Array<CmsEventAlias> = ['publish']

export default defineCms({
  collections: [],
  webhooks: [
    purge,
    {
      url: 'https://search.example.com/index',
      events: ['change', 'document.updated', 'update'],
    },
    { url: 'https://audit.example.com', events: ['document.deleted'] },
  ],
})

export const unrelated = { events: ['publish'], label: 'kept: no url' }
export { names }
