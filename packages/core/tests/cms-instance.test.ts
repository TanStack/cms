import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  createCms,
  defineCms,
  defineCmsConfig,
  defineCollection,
  getCmsConfig,
  runWithCmsConfig,
} from '../src/index'
import type { Cms, CmsConfig } from '../src/index'

const GLOBAL_CONFIG_KEY = '__tanstack_cms_config__' as const

function globalConfig(): CmsConfig | undefined {
  return (globalThis as Record<string, unknown>)[GLOBAL_CONFIG_KEY] as
    | CmsConfig
    | undefined
}

function baseConfig(marker: string) {
  return {
    collections: {
      [marker]: defineCollection({
        name: marker,
        label: marker,
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' as const }],
      }),
    },
    blockTypes: [],
  }
}

describe('createCms', () => {
  it('does not mutate the global on construction', () => {
    // Register a known baseline so we can detect a stray mutation.
    defineCms(baseConfig('baseline'))
    const before = globalConfig()

    const instance = createCms(baseConfig('instance-only'))

    // Construction returned a usable config...
    expect(instance.config.collections['instance-only']).toBeDefined()
    // ...but left the ambient global exactly as it was.
    expect(globalConfig()).toBe(before)
    expect(getCmsConfig().collections['baseline']).toBeDefined()
    expect(getCmsConfig().collections['instance-only']).toBeUndefined()
  })

  it('run() scopes getCmsConfig() to the instance config', () => {
    defineCms(baseConfig('ambient'))
    const instance = createCms(baseConfig('scoped'))

    const seen = instance.run(() => getCmsConfig())
    expect(seen).toBe(instance.config)
    expect(seen.collections['scoped']).toBeDefined()

    // After run() returns, the ambient global is unchanged.
    expect(getCmsConfig().collections['ambient']).toBeDefined()
    expect(getCmsConfig().collections['scoped']).toBeUndefined()
  })

  it('register() makes getCmsConfig() return the instance config', () => {
    const instance = createCms(baseConfig('registered'))
    const returned = instance.register()

    expect(returned).toBe(instance.config)
    expect(getCmsConfig()).toBe(instance.config)
    expect(globalConfig()).toBe(instance.config)
  })

  it('keeps two instances isolated under run()', () => {
    const a = createCms(baseConfig('alpha'))
    const b = createCms(baseConfig('beta'))

    a.run(() => {
      expect(getCmsConfig().collections['alpha']).toBeDefined()
      expect(getCmsConfig().collections['beta']).toBeUndefined()

      // Nesting b inside a's scope sees b, then falls back to a.
      b.run(() => {
        expect(getCmsConfig().collections['beta']).toBeDefined()
        expect(getCmsConfig().collections['alpha']).toBeUndefined()
      })

      expect(getCmsConfig().collections['alpha']).toBeDefined()
    })
  })

  it('throws for a bad i18n.defaultLocale', () => {
    expect(() =>
      createCms({
        ...baseConfig('bad-i18n-create'),
        i18n: { locales: [{ code: 'en' }], defaultLocale: 'fr' },
      }),
    ).toThrow(/defaultLocale "fr" is not one of/)
  })
})

describe('defineCmsConfig', () => {
  it('is a pure identity helper with no side effects', () => {
    defineCms(baseConfig('identity-baseline'))
    const before = globalConfig()

    const input = baseConfig('identity')
    const result = defineCmsConfig(input)

    expect(result).toBe(input)
    expect(globalConfig()).toBe(before)
    expect(getCmsConfig().collections['identity']).toBeUndefined()
  })
})

describe('defineCms', () => {
  it('sets the global and returns the resolved config', () => {
    const returned = defineCms(baseConfig('define'))
    expect(getCmsConfig()).toBe(returned)
    expect(globalConfig()).toBe(returned)
    expect(returned.collections['define']).toBeDefined()
  })

  it('throws for a bad i18n.defaultLocale', () => {
    expect(() =>
      defineCms({
        ...baseConfig('bad-i18n-define'),
        i18n: { locales: [{ code: 'en' }], defaultLocale: 'fr' },
      }),
    ).toThrow(/defaultLocale "fr" is not one of/)
  })
})

describe('types', () => {
  it('preserves const-generic inference through to instance.config', () => {
    const instance = createCms({
      collections: {
        article: defineCollection({
          name: 'article',
          label: 'Article',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' as const }],
        }),
      },
      blockTypes: [],
    })
    expectTypeOf(instance).toMatchTypeOf<Cms>()
    // const-generic inference flows through to the resolved config: the
    // collection's field literal types (titleField, field names) are preserved.
    expectTypeOf(
      instance.config.collections.article.titleField,
    ).toEqualTypeOf<'title'>()
  })
})

// Touch runWithCmsConfig so its import is used (behavior unchanged check).
describe('runWithCmsConfig interop', () => {
  it('still scopes config directly', () => {
    const cfg = createCms(baseConfig('direct')).config
    const seen = runWithCmsConfig(cfg, () => getCmsConfig())
    expect(seen).toBe(cfg)
  })
})
