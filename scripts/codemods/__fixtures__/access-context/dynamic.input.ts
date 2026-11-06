import type { CmsSession } from '@tanstack/cms-core'
import type { QueryDocumentsOptions } from '@tanstack/cms-core/server'

export async function listing(live: boolean) {
  const { queryDocuments } = await import('@tanstack/cms-core/server')
  return queryDocuments({ collection: 'post', publishedOnly: live })
}

export async function search(
  session: CmsSession,
  options: QueryDocumentsOptions,
) {
  const { queryDocuments, systemContext } =
    await import('@tanstack/cms-core/server')
  void systemContext
  return [
    await queryDocuments({ ...options, session }),
    await queryDocuments(options),
  ]
}
