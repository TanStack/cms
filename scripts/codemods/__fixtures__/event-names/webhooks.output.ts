import { defineCms } from '@tanstack/cms-core'
import type { CmsContentEvent, CmsWebhook } from '@tanstack/cms-core'

const purge: CmsWebhook = {
  url: 'https://cdn.example.com/purge',
  events: ['document.published', 'document.unpublished', 'document.deleted'],
}

const names: Array<CmsContentEvent> = ['document.published']

export default defineCms({
  collections: [],
  webhooks: [
    purge,
    {
      url: 'https://search.example.com/index',
      events: ['document.created', 'document.updated'],
    },
    { url: 'https://audit.example.com', events: ['document.deleted'] },
  ],
})

export const unrelated = { events: ['publish'], label: 'kept: no url' }
export { names }
