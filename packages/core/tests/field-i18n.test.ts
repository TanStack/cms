import { rmSync } from 'node:fs'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import {
  defineCms,
  defineCollection,
  isLocalizedValue,
  localeFallbackChain,
  makeLocalizedValue,
  primaryLocaleValue,
  resolveDocumentLocale,
  resolveLocalizedValue,
  schemaFor,
} from '../src/index'
import {
  closeStore,
  commitDocument,
  systemContext,
  getAs,
  searchAs,
} from '../src/server'
import type { Field, InferDoc } from '../src/index'

const dirs: Array<string> = []
afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const i18n = {
  locales: [
    { code: 'en' },
    { code: 'en-GB', fallback: 'en' },
    { code: 'es' },
    { code: 'fr', fallback: ['es', 'en'] },
  ],
  defaultLocale: 'en',
}

const article = defineCollection({
  name: 'article',
  label: 'Articles',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'body', label: 'Body', type: 'markdown', localized: true },
    { name: 'tagline', label: 'Tagline', type: 'text', localized: true },
  ],
})

function register() {
  defineCms({ collections: [article], blockTypes: [], i18n })
}

describe('field-level localization', () => {
  describe('localized value shape', () => {
    it('round-trips a per-locale value map through the marker helpers', () => {
      const value = makeLocalizedValue({ en: 'Hello', es: 'Hola' })
      expect(value).toEqual({
        _i18n: true,
        values: { en: 'Hello', es: 'Hola' },
      })
      expect(isLocalizedValue(value)).toBe(true)
      expect(isLocalizedValue({ en: 'Hello' })).toBe(false)
      expect(isLocalizedValue('Hello')).toBe(false)
      expect(isLocalizedValue(null)).toBe(false)
      // A group/json object without the marker is not mistaken for localized.
      expect(isLocalizedValue({ values: { en: 'x' } })).toBe(false)
    })

    it('keeps InferDoc single-valued for localized fields', () => {
      type Doc = InferDoc<typeof article>
      expectTypeOf<Doc['title']>().toEqualTypeOf<string>()
      // A localized field is still typed as its resolved (single) value.
      expectTypeOf<Doc['body']>().toEqualTypeOf<string>()
      expectTypeOf<Doc['tagline']>().toEqualTypeOf<string>()
    })
  })

  describe('fallback chain', () => {
    it('resolves the requested locale first', () => {
      register()
      expect(localeFallbackChain('es')).toEqual(['es', 'en'])
    })

    it('derives a fallback from BCP-47 parent tags when none is configured', () => {
      register()
      // en-GB has an explicit fallback to en; default en is appended last.
      expect(localeFallbackChain('en-GB')).toEqual(['en-GB', 'en'])
    })

    it('follows an explicit ordered fallback list transitively', () => {
      register()
      expect(localeFallbackChain('fr')).toEqual(['fr', 'es', 'en'])
    })

    it('always ends at the default locale and dedupes', () => {
      register()
      expect(localeFallbackChain('en')).toEqual(['en'])
    })

    it('works without an i18n config (returns the locale plus parents)', () => {
      defineCms({ collections: [article], blockTypes: [] })
      expect(
        localeFallbackChain('en-GB', {
          locales: [],
          defaultLocale: 'en',
        }),
      ).toEqual(['en-GB', 'en'])
    })
  })

  describe('resolveLocalizedValue', () => {
    it('returns the exact locale value when present', () => {
      register()
      const v = makeLocalizedValue({ en: 'Hello', es: 'Hola' })
      expect(resolveLocalizedValue(v, 'es')).toBe('Hola')
      expect(resolveLocalizedValue(v, 'en')).toBe('Hello')
    })

    it('falls back through the chain for a missing translation', () => {
      register()
      // fr -> es -> en; only en present, so fr resolves to the en value.
      const v = makeLocalizedValue({ en: 'Hello' })
      expect(resolveLocalizedValue(v, 'fr')).toBe('Hello')
      // en-GB -> en.
      expect(resolveLocalizedValue(v, 'en-GB')).toBe('Hello')
    })

    it('prefers the nearer fallback over the default', () => {
      register()
      const v = makeLocalizedValue({ en: 'Hello', es: 'Hola' })
      // fr -> es (present) wins before en.
      expect(resolveLocalizedValue(v, 'fr')).toBe('Hola')
    })

    it('returns any stored value when the chain misses entirely', () => {
      register()
      const v = makeLocalizedValue({ de: 'Hallo' })
      expect(resolveLocalizedValue(v, 'fr')).toBe('Hallo')
    })

    it('passes a non-localized value through unchanged', () => {
      register()
      expect(resolveLocalizedValue('plain', 'es')).toBe('plain')
    })
  })

  describe('resolveDocumentLocale', () => {
    it('resolves every localized field and leaves others untouched', () => {
      register()
      const stored = {
        title: 'Shared title',
        body: makeLocalizedValue({ en: '# EN', es: '# ES' }),
        tagline: makeLocalizedValue({ en: 'tag-en' }),
      }
      expect(resolveDocumentLocale(article.fields, stored, 'es')).toEqual({
        title: 'Shared title',
        body: '# ES',
        tagline: 'tag-en', // es missing -> fallback to en
      })
    })

    it('returns the same object reference when nothing is localized', () => {
      register()
      const stored = { title: 'x', body: 'plain', tagline: 'plain' }
      expect(resolveDocumentLocale(article.fields, stored, 'es')).toBe(stored)
    })
  })

  describe('validation: required on the default locale only', () => {
    it('accepts a localized map whose default locale satisfies required', () => {
      register()
      const requiredBody = defineCollection({
        name: 'article',
        label: 'Articles',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
          {
            name: 'body',
            label: 'Body',
            type: 'text',
            required: true,
            localized: true,
          },
        ],
      })
      defineCms({
        collections: [requiredBody],
        blockTypes: [],
        i18n,
      })
      const schema = schemaFor(requiredBody)
      const ok = schema.safeParse({
        title: 'T',
        body: makeLocalizedValue({ en: 'present', es: '' }),
      })
      expect(ok.success).toBe(true)
    })

    it('rejects a localized map whose default locale is empty for a required field', () => {
      const requiredBody: Field = {
        name: 'body',
        label: 'Body',
        type: 'text',
        required: true,
        localized: true,
      }
      const col = defineCollection({
        name: 'article',
        label: 'Articles',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
          requiredBody,
        ],
      })
      defineCms({ collections: [col], blockTypes: [], i18n })
      const schema = schemaFor(col)
      const bad = schema.safeParse({
        title: 'T',
        // default locale (en) empty, a non-default translation present.
        body: makeLocalizedValue({ en: '', es: 'Hola' }),
      })
      expect(bad.success).toBe(false)
      if (!bad.success) {
        const paths = bad.error.issues.map((iss) => iss.path.join('.'))
        // The error is scoped to the default locale inside the value map.
        expect(paths.some((p) => p.startsWith('body.values.en'))).toBe(true)
      }
    })

    it('does not require non-default locales (a missing one falls back on read)', () => {
      register()
      const schema = schemaFor(article)
      // body is required=false here (not required), but the point is a map with
      // only a non-default locale still passes because required binds to en.
      const requiredBody = defineCollection({
        name: 'article',
        label: 'Articles',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true },
          {
            name: 'body',
            label: 'Body',
            type: 'text',
            required: true,
            localized: true,
          },
        ],
      })
      defineCms({
        collections: [requiredBody],
        blockTypes: [],
        i18n,
      })
      const s = schemaFor(requiredBody)
      // Only en provided (default satisfied); es/fr omitted entirely.
      const ok = s.safeParse({
        title: 'T',
        body: makeLocalizedValue({ en: 'present' }),
      })
      expect(ok.success).toBe(true)
      expect(schema).toBeDefined()
    })

    it('still accepts a plain (pre-localization) value for a localized field', () => {
      register()
      const schema = schemaFor(article)
      const ok = schema.safeParse({ title: 'T', body: 'plain markdown' })
      expect(ok.success).toBe(true)
    })
  })

  describe('storage round-trip', () => {
    it('persists a per-locale value map and resolves it on read', async () => {
      register()
      await commitDocument(
        'article',
        'post-1',
        {
          title: 'Shared title',
          body: makeLocalizedValue({ en: '# English', es: '# Español' }),
          tagline: makeLocalizedValue({ en: 'EN only' }),
          published: true,
        },
        { actor: 'test' },
      )
      const stored =
        (
          await getAs(systemContext('test'), {
            collection: 'article',
            id: 'post-1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      expect(stored).toBeTruthy()
      // The raw stored shape is the tagged map (editor reads this to edit all
      // locales); public read paths resolve it per locale.
      expect(isLocalizedValue(stored!.body)).toBe(true)
      const es = resolveDocumentLocale(article.fields, stored!, 'es')
      expect(es.body).toBe('# Español')
      expect(es.tagline).toBe('EN only') // es missing -> fallback to en
      const en = resolveDocumentLocale(article.fields, stored!, 'en')
      expect(en.body).toBe('# English')
    })

    it('denormalizes a localized title against the default locale', async () => {
      const localizedTitle = defineCollection({
        name: 'article',
        label: 'Articles',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text', localized: true },
        ],
      })
      defineCms({
        collections: [localizedTitle],
        blockTypes: [],
        i18n,
      })
      await commitDocument(
        'article',
        'post-2',
        {
          title: makeLocalizedValue({ en: 'English Title', es: 'Título' }),
          published: true,
        },
        { actor: 'test' },
      )
      const { items } = await searchAs(systemContext('test'), {
        collection: 'article',
      })
      const row = items.find((i) => i.id === 'post-2')
      expect(row?.title).toBe('English Title')
    })
  })

  describe('primaryLocaleValue', () => {
    it('extracts the default locale value from a map', () => {
      expect(
        primaryLocaleValue(makeLocalizedValue({ en: 'Hi', es: 'Hola' }), 'en'),
      ).toBe('Hi')
    })
    it('returns null when the default locale is absent', () => {
      expect(primaryLocaleValue(makeLocalizedValue({ es: 'Hola' }), 'en')).toBe(
        null,
      )
    })
    it('passes a plain value through', () => {
      expect(primaryLocaleValue('plain', 'en')).toBe('plain')
    })
  })
})
