import { describe, expectTypeOf, it } from 'vitest'
import { defineCms, defineCollection, defineOp } from '@tanstack/cms-core'
import { createCmsClient } from '../src/index'
import type { StandardSchemaV1 } from '@tanstack/cms-core'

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
