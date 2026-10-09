import { describe, expectTypeOf, it } from 'vitest'
import { defineCms, defineCollection } from '@tanstack/cms-core'
import { createCmsClient } from '../src/index'

const typedCms = {
  collections: {
    post: defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'views', label: 'Views', type: 'number' },
      ],
    }),
  },
  blockTypes: [],
} as const satisfies Parameters<typeof defineCms>[0]

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof typedCms
  }
}

describe('Register augmentation', () => {
  it('types collection documents', () => {
    const cms = createCmsClient({ baseUrl: 'http://x' })
    type Post = NonNullable<
      Awaited<ReturnType<ReturnType<typeof cms.collection<'post'>>['get']>>
    >
    expectTypeOf<Post['title']>().toEqualTypeOf<string>()
    expectTypeOf<Post['views']>().toEqualTypeOf<number>()
    // @ts-expect-error not a registered collection
    cms.collection('nope')
  })
})
