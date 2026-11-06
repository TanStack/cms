import { createServerFn } from '@tanstack/react-start'
import type { SearchRequest } from '@tanstack/search-core'
import { picks } from './collection'

async function features() {
  const { getRequest } = await import('@tanstack/react-start/server')
  const { resolveSession } = await import('@tanstack/cms-core/server')
  const { resolveFlags } = await import('@tanstack/cms-core')
  const session = await resolveSession(getRequest())
  return {
    session,
    flags: resolveFlags(
      {
        'search.ai-translate': { allow: ['admin', 'signed-in'] },
        'search.ai-summarize': 'admin-only',
      },
      { user: session.user, role: session.role },
    ),
  }
}
export const getSearchFeatures = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { flags } = await features()
    return {
      translate:
        flags['search.ai-translate'] && !!process.env.SEARCH_AI_ENDPOINT,
      summarize:
        flags['search.ai-summarize'] && !!process.env.SEARCH_AI_ENDPOINT,
    }
  },
)
export const searchPicks = createServerFn({ method: 'POST' })
  .validator((input: SearchRequest) => input)
  .handler(async ({ data }) => {
    const { createCmsSearch } = await import('@tanstack/search-cms')
    const { accessContext } = await import('@tanstack/cms-core/server')
    const { session } = await features()
    return createCmsSearch({
      collection: picks,
      access: accessContext({ session, publicRead: true }),
    }).search(data)
  })
export const translatePicks = createServerFn({ method: 'POST' })
  .validator((input: string) => input)
  .handler(async ({ data }) => {
    const { createSearchAi } = await import('@tanstack/search-ai')
    const { cmsSearchFields } = await import('@tanstack/search-cms')
    const { flags } = await features()
    const endpoint = process.env.SEARCH_AI_ENDPOINT
    const ai = createSearchAi({
      fields: cmsSearchFields(picks),
      enabled: (feature) =>
        !!endpoint &&
        flags[
          feature === 'translate'
            ? 'search.ai-translate'
            : 'search.ai-summarize'
        ],
      provider: {
        async translate(input) {
          if (!endpoint) throw new Error('AI provider is not configured')
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(process.env.SEARCH_AI_TOKEN
                ? { authorization: `Bearer ${process.env.SEARCH_AI_TOKEN}` }
                : {}),
            },
            body: JSON.stringify({
              text: input.text,
              fields: input.fields,
              instruction: input.instruction,
            }),
            signal: input.signal,
          })
          if (!response.ok) throw new Error('AI provider request failed')
          return (await response.json()) as unknown
        },
      },
    })
    return ai.translate(data)
  })
