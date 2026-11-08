/**
 * Server functions exposing the ingest artifacts to the client (the /report
 * page and the preview sidebar).
 */
import { createServerFn } from '@tanstack/react-start'

export const getIngestReport = createServerFn({ method: 'GET' }).handler(
  async () => {
    const m = await import('./ingest-artifacts.server')
    return m.readReport()
  },
)

export const getNav = createServerFn({ method: 'GET' }).handler(async () => {
  const m = await import('./ingest-artifacts.server')
  return m.readNav()
})
