import { createServerFn } from '@tanstack/react-start'
import type { SearchRequest } from '@tanstack/search-core'
import { person } from './collections'

export const searchPeople = createServerFn({ method: 'POST' })
  .validator((input: SearchRequest) => input)
  .handler(async ({ data }) => {
    const { getRequest } = await import('@tanstack/react-start/server')
    const { accessContext, resolveSession } =
      await import('@tanstack/cms-core/server')
    const { createCmsSearch } = await import('@tanstack/search-cms')
    const session = await resolveSession(getRequest())
    return createCmsSearch({
      collection: person,
      access: accessContext({ session, publicRead: true }),
    }).search(data)
  })
