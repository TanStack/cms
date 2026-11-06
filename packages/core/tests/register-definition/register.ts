/**
 * `Register` augmented with a light definition. Type-checked on its own
 * (`tsc -p tests/register-definition`), since the augmentation is global to a
 * program and the other core tests run unregistered.
 */
import { expectTypeOf } from 'vitest'
import {
  adminPath,
  defineCollection,
  definePluginDefinition,
} from '../../src/index'
import { defineCmsDefinition } from '../../src/definition'
import type {
  RegisteredAdminBasePath,
  RegisteredCollectionName,
  RegisteredCollections,
  RegisteredDoc,
  RegisteredOpName,
} from '../../src/index'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'views', label: 'Views', type: 'number' },
  ],
})

const analytics = definePluginDefinition({
  name: 'analytics',
  collections: [
    defineCollection({
      name: 'pageview',
      label: 'Page views',
      titleField: 'path',
      fields: [{ name: 'path', label: 'Path', type: 'text' }],
    }),
  ],
})

export const definition = defineCmsDefinition({
  collections: [post],
  admin: { basePath: '/admin' },
  plugins: [analytics],
})

declare module '../../src/index' {
  interface Register {
    cms: typeof definition
  }
}

expectTypeOf<RegisteredCollectionName>().toEqualTypeOf<'post' | 'pageview'>()
expectTypeOf<RegisteredCollections['post']>().toEqualTypeOf<typeof post>()
expectTypeOf<RegisteredDoc<'post'>['title']>().toEqualTypeOf<string>()
expectTypeOf<RegisteredDoc<'post'>['views']>().toEqualTypeOf<number>()
expectTypeOf<RegisteredDoc<'pageview'>['path']>().toEqualTypeOf<string>()
expectTypeOf<RegisteredAdminBasePath>().toEqualTypeOf<'/admin'>()
expectTypeOf(adminPath('/content')).toEqualTypeOf<'/admin/content'>()
expectTypeOf<RegisteredOpName>().toEqualTypeOf<never>()
