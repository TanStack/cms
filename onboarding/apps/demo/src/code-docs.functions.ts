import { createServerFn } from '@tanstack/react-start'

const CODE_DOC_PAGES = [
  'account',
  'product',
  'merged',
  'entertainment',
] as const

export type CodeDocPage = (typeof CODE_DOC_PAGES)[number]

/** Rendered HTML for a variant's source panel. Shiki and the raw sources stay on the server. */
export const getCodeDoc = createServerFn({ method: 'GET' })
  .validator((page: CodeDocPage) => {
    if (!CODE_DOC_PAGES.includes(page)) {
      throw new Error(`Unknown code doc page: ${String(page)}`)
    }
    return page
  })
  .handler(async ({ data }) => {
    const { renderCodeDoc } = await import('./code-docs.server')
    return renderCodeDoc(data)
  })
