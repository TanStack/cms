import { onCmsEvent } from '@tanstack/cms-core/server'

export const webhook = {
  url: 'https://hooks.example.com',
  events: ['document.published', 'document.created'],
}

onCmsEvent('document.deleted', () => {})
export const verbs = ['publish', 'delete']
onCmsEvent(['constructor'], () => {})
