import { runWithSession, systemContext, readDocumentAs } from '@tanstack/cms-core/server'
import type { CmsSession } from '@tanstack/cms-core'

export async function load(session: CmsSession, id: string) {
  return runWithSession(session, () => readDocumentAs(systemContext('access-context codemod: was an unscoped read'), 'post', id))
}

export async function current() {
  const { currentSession } = await import('@tanstack/cms-core/server')
  return currentSession()
}
