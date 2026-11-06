import { describe, expectTypeOf, it } from 'vitest'
import { defineCms, defineCollection, defineOp } from '@tanstack/cms-core'
import { createCmsClient, related } from '../src/index'
import type { Doc, StandardSchemaV1 } from '@tanstack/cms-core'

// A minimal Standard Schema whose inferred input/output is `T`, so the test
// needs no validator library (zod isn't a client dependency).
function schema<T>(): StandardSchemaV1<T, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (value) => ({ value: value as T }),
    },
  }
}

interface GreetInput {
  name: string
  times?: number
}

// An app op registered via `defineCms({ ops })`. The `input` schema's parsed
// type drives `call`'s input; `run`'s resolved return drives `call`'s result.
const greetOp = defineOp({
  name: 'greet',
  access: 'public',
  description: 'Greet someone.',
  input: schema<GreetInput>(),
  run: async (input) => ({
    message: `hi ${input.name}`,
    count: input.times ?? 1,
  }),
})

const typedCms = {
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'views', label: 'Views', type: 'number' },
        {
          name: 'author',
          label: 'Author',
          type: 'relation',
          collection: 'author',
        },
        {
          name: 'coauthors',
          label: 'Co-authors',
          type: 'relation',
          collection: 'author',
          many: true,
        },
      ],
    }),
    defineCollection({
      name: 'author',
      label: 'Authors',
      titleField: 'name',
      fields: [{ name: 'name', label: 'Name', type: 'text' }],
    }),
  ],
  blockTypes: [],
  ops: [greetOp],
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

  // Type-level only: assert the `call` overloads without invoking a real fetch.
  // The calls live inside an arrow that is never executed, so `expectTypeOf`
  // (a no-op at runtime) only inspects their types.
  it('types call() input and result for a registered app op', () => {
    const cms = createCmsClient({ baseUrl: 'http://x' })
    expectTypeOf(() => {
      expectTypeOf(
        cms.call('greet', { name: 'ada', times: 2 }),
      ).resolves.toEqualTypeOf<{ message: string; count: number }>()

      // @ts-expect-error `name` must be a string, not a number
      cms.call('greet', { name: 123 })

      // @ts-expect-error `name` is required by the op schema
      cms.call('greet', {})
    }).toBeFunction()
  })

  it('types get/list results and related() from the relation fields', () => {
    const cms = createCmsClient({ baseUrl: 'http://x' })
    expectTypeOf(async () => {
      const post = await cms.get({ collection: 'post', id: 'a' })
      if (!post) return
      expectTypeOf(post.collection).toEqualTypeOf<'post'>()
      expectTypeOf(post.doc.title).toEqualTypeOf<string>()
      const author = related(post, 'author')
      expectTypeOf(author?.name).toEqualTypeOf<string | undefined>()
      const coauthors = related(post, 'coauthors')
      expectTypeOf(coauthors?.[0]?.name).toEqualTypeOf<string | undefined>()
      expectTypeOf(related(post, 'blocks.0.author')).toEqualTypeOf<
        Doc | Array<Doc> | null
      >()
      const page = await cms.list({ collection: 'post' })
      expectTypeOf(related(page.items[0]!, 'author')?.name).toEqualTypeOf<
        string | undefined
      >()
    }).toBeFunction()
  })

  it('keeps call() permissive for unregistered / dynamic names', () => {
    const cms = createCmsClient({ baseUrl: 'http://x' })
    expectTypeOf(() => {
      expectTypeOf(
        cms.call<{ ok: boolean }>('some_dynamic_op', { anything: true }),
      ).resolves.toEqualTypeOf<{ ok: boolean }>()
      expectTypeOf(cms.call('another_op')).resolves.toEqualTypeOf<unknown>()
    }).toBeFunction()
  })
})
