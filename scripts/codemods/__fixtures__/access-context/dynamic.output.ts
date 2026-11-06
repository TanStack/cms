import type { CmsSession } from '@tanstack/cms-core'
import type { QueryDocumentsOptions } from '@tanstack/cms-core/server'

export async function listing(live: boolean) {
  const { systemContext, queryDocumentsAs } = await import('@tanstack/cms-core/server')
  return queryDocumentsAs(systemContext('access-context codemod: was an unscoped read', { mode: live ? 'live' : 'edit' }), { collection: 'post' })
}

export async function search(
  session: CmsSession,
  options: QueryDocumentsOptions,
) {
  const { systemContext, accessContext, queryDocumentsAs } =
    await import('@tanstack/cms-core/server')
  void systemContext
  return [
    await queryDocumentsAs(accessContext({ session, mode: 'edit' }), { ...options }),
    await queryDocumentsAs(systemContext('access-context codemod: was an unscoped read'), options),
  ]
}
