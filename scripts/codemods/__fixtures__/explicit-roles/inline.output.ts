import type { Collection } from '@tanstack/cms-core'

const fields = [
  { name: 'name', label: 'Name', type: 'text' as const },
  { name: 'summary', label: 'Summary', type: 'textarea' as const },
]

export const tag: Collection = { name: 'tag', label: 'Tags', titleField: 'name', summaryField: 'summary', fields }
