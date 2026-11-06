import { onCmsEvent } from '@tanstack/cms-core/server'

declare function purge(id: string): void
declare const custom: string

onCmsEvent('document.published', (event) => purge(event.id))
onCmsEvent(['document.created', 'document.updated'], (event) => purge(event.id))
onCmsEvent(['document.deleted', custom], (event) => purge(event.id))
onCmsEvent((event) => purge(event.id))
