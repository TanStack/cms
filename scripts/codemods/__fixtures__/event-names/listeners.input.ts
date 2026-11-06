import { onCmsEvent } from '@tanstack/cms-core/server'

declare function purge(id: string): void
declare const custom: string

onCmsEvent('publish', (event) => purge(event.id))
onCmsEvent('change', (event) => purge(event.id))
onCmsEvent(['delete', custom], (event) => purge(event.id))
onCmsEvent((event) => purge(event.id))
