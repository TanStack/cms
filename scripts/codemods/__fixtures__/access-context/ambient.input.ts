import { readDocument, runWithSession } from '@tanstack/cms-core/server'
import type { CmsSession } from '@tanstack/cms-core'

export async function load(session: CmsSession, id: string) {
  return runWithSession(session, () => readDocument('post', id))
}

export async function current() {
  const { currentSession } = await import('@tanstack/cms-core/server')
  return currentSession()
}
