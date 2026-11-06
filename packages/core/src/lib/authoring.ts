/**
 * The pure authoring helpers for collections, blocks, fields, and plugins:
 * identity functions and plain-data builders.
 *
 * No runtime imports, on purpose: `@tanstack/cms-core/definition` re-exports
 * these, and Node loads that entry with type stripping alone when Vite reads
 * a `cms.definition.ts` (see `src/definition.ts`). The root entry re-exports
 * the same functions.
 */
import type {
  BlockType,
  BuiltInFieldType,
  Collection,
  DefineCollectionInput,
  Field,
  FieldTypeDefinition,
} from '../schema'
import type { AssetFieldOptions } from '../assets'
import type { CmsPluginDefinition } from '../config'

/** Type-safe identity helper for a custom field type. */
export function defineFieldType<const TName extends string>(
  definition: FieldTypeDefinition<TName>,
): FieldTypeDefinition<TName> {
  if (BUILT_IN_FIELD_TYPES.has(definition.name)) {
    throw new Error(
      `defineFieldType: "${definition.name}" is a built-in field type.`,
    )
  }
  assertNoFieldTypeComponents(definition, 'defineFieldType')
  return definition
}

const RENDERERS_HINT =
  'renderers module (`@tanstack/cms-ui-react`) and pass its path to ' +
  "`createRoutes(definition, { renderers: '../cms.renderers.tsx' })`, or pass " +
  '`renderers` to the component in your own routes.'

/** Throws when a field type still carries an admin `input` or `cell` component. */
export function assertNoFieldTypeComponents(
  definition: FieldTypeDefinition,
  where: string,
): void {
  for (const key of ['input', 'cell'] as const) {
    if (key in definition) {
      throw new TypeError(
        `${where}: field type "${definition.name}" has ${key === 'input' ? 'an' : 'a'} \`${key}\`. Field ` +
          'type inputs and cells moved out of the config: export ' +
          `\`defineRenderers({ fieldTypes: { ${definition.name}: { ${key}: Component } } })\` ` +
          `from a ${RENDERERS_HINT}`,
      )
    }
  }
}

/**
 * Throws when a field, or a `group` / `array` sub-field, has an `input` that
 * isn't the name of a bound input.
 */
export function assertNoFieldComponents(
  fields: ReadonlyArray<Field> | undefined,
  where: string,
  prefix = '',
): void {
  for (const field of fields ?? []) {
    const path = `${prefix}${field.name}`
    const input: unknown = field.input
    if (input !== undefined && typeof input !== 'string') {
      throw new TypeError(
        `${where}: field "${path}" has an \`input\` component. Field inputs ` +
          `moved out of the config: set \`input: '${field.name}'\` and export ` +
          `\`defineRenderers({ inputs: { ${field.name}: Component } })\` from a ` +
          RENDERERS_HINT,
      )
    }
    assertNoFieldComponents(field.fields, where, `${path}.`)
  }
}

const BUILT_IN_FIELD_TYPES: ReadonlySet<string> = new Set<BuiltInFieldType>([
  'text',
  'textarea',
  'markdown',
  'number',
  'boolean',
  'image',
  'asset',
  'blocks',
  'select',
  'multiselect',
  'relation',
  'date',
  'datetime',
  'json',
  'slug',
  'email',
  'url',
  'color',
  'richtext',
  'group',
  'array',
])

/** Whether `type` is one of the field types the engine ships with. */
export function isBuiltInFieldType(type: string): type is BuiltInFieldType {
  return BUILT_IN_FIELD_TYPES.has(type)
}

/**
 * Type-safe identity helper for defining a collection with literal field names,
 * types, and options preserved for `InferDoc<typeof myCollection>`.
 *
 * Inside the argument, the `hooks` and `path` callbacks see the document type
 * inferred from the collection's `fields` (so e.g. a `preValidate` hook's
 * `args.doc` and a `path(doc, id)` callback's `doc` carry the declared fields),
 * rather than the loose `Doc`. The returned value preserves the collection's
 * literal types, so `InferDoc<typeof myCollection>` (and the literal
 * `titleField`, field names, …) continue to work unchanged. The returned type's
 * `hooks`/`path` are widened back to the loose `Collection` default so the
 * value stays assignable to a bare `Collection` everywhere (the `collections`
 * registry, `schemaFor`, the server store, …).
 *
 * Two type parameters are used so inference flows in the right order: `TFields`
 * is inferred first from the `fields` member and used to contextually type the
 * `hooks`/`path` callbacks; `TCollection` then captures the full collection
 * literal for the return type. Both are `const` so field literals survive.
 */
export function defineCollection<
  const TFields extends Array<Field>,
  const TCollection extends DefineCollectionInput<TFields>,
>(
  collection: TCollection & DefineCollectionInput<TFields>,
): Omit<TCollection, 'hooks' | 'path'> & Pick<Collection, 'hooks' | 'path'> {
  assertNoFieldComponents(
    collection.fields,
    `defineCollection: collection "${collection.name}"`,
  )
  // Identity at runtime; the cast only widens the `hooks`/`path` callbacks back
  // to the loose `Collection` default (the inferred-doc types in the argument
  // don't structurally overlap the widened result).
  // oxlint-disable-next-line eslint-js/no-restricted-syntax -- intentional widening of the declared doc-typed callbacks back to the loose Collection default
  return collection as unknown as Omit<TCollection, 'hooks' | 'path'> &
    Pick<Collection, 'hooks' | 'path'>
}

/**
 * Type-safe identity helper for defining a block type with literal `_type`,
 * field names, and options preserved for `InferBlock<typeof myBlock>`.
 * A block type is data only; its React renderer is bound in the renderers
 * module (`defineRenderers({ blocks })` from `@tanstack/cms-ui-react`).
 */
export function defineBlock<const TBlock extends BlockType>(
  block: TBlock,
): TBlock {
  assertNoBlockComponent(block, 'defineBlock')
  return block
}

/**
 * Throws when a block type still carries a renderer `component`, or one of its
 * fields an `input` component.
 */
export function assertNoBlockComponent(block: BlockType, where: string): void {
  if ('component' in block) {
    throw new TypeError(
      `${where}: block type "${block.type}" has a \`component\`. Block ` +
        'renderers moved out of the config: export ' +
        `\`defineRenderers({ blocks: { ${block.type}: Component } })\` from a ` +
        'renderers module (`@tanstack/cms-ui-react`) and pass its path to ' +
        "`createRoutes(definition, { renderers: '../cms.renderers.tsx' })`, " +
        'or pass `renderers` to `BlocksView` in your own routes.',
    )
  }
  assertNoFieldComponents(block.fields, `${where}: block type "${block.type}"`)
}

/**
 * A `seo` group field for collections: per-document title, description,
 * social image, canonical URL, and `noindex` overrides. `cmsHead` and the
 * sitemap read it when present.
 */
export function seoField(): Field {
  return {
    name: 'seo',
    label: 'SEO',
    type: 'group',
    fields: [
      {
        name: 'title',
        label: 'Meta title',
        type: 'text',
        required: false,
        max: 70,
      },
      {
        name: 'description',
        label: 'Meta description',
        type: 'textarea',
        required: false,
        max: 160,
      },
      { name: 'image', label: 'Social image', type: 'image', required: false },
      {
        name: 'canonical',
        label: 'Canonical URL',
        type: 'url',
        required: false,
      },
      {
        name: 'noindex',
        label: 'Hide from search engines',
        type: 'boolean',
        required: false,
      },
    ],
  }
}

/**
 * A redirect target the site will send: a same-site path (`/docs`, not the
 * protocol-relative `//host`) or an absolute `http:` / `https:` URL.
 */
export function isSafeRedirectTarget(to: unknown): to is string {
  if (typeof to !== 'string') return false
  const t = to.trim()
  if (t.startsWith('/')) return !/^\/[/\\]/.test(t)
  try {
    const { protocol } = new URL(t)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * A collection of redirects (`from` path → `to` path or URL). Add it to
 * `defineCms({ collections })`; the public catch-all route and
 * `handleRedirect` consult it for unmatched paths.
 */
export function redirectsCollection(name = 'redirect'): Collection {
  return {
    name,
    label: 'Redirects',
    titleField: 'from',
    fields: [
      {
        name: 'from',
        label: 'From path',
        type: 'text',
        required: true,
        unique: true,
        index: true,
        validate: (v) =>
          typeof v === 'string' && v.startsWith('/')
            ? undefined
            : 'Must be a path starting with /',
      },
      {
        name: 'to',
        label: 'To (path or URL)',
        type: 'text',
        required: true,
        validate: (v) =>
          isSafeRedirectTarget(v)
            ? undefined
            : 'Must be a path starting with / or an http(s) URL',
      },
      {
        name: 'permanent',
        label: 'Permanent (301)',
        type: 'boolean',
        defaultValue: true,
      },
    ],
  }
}

/**
 * A strongly-typed `asset` field: a specialization of `relation` that targets
 * the asset collection and stores the asset id (or ids for `many`). `kinds`
 * narrows the picker to specific asset classes (e.g. `['image']`). The target
 * collection is resolved from `defineCms({ assets: { collection } })`.
 *
 * ```ts
 * fields: [assetField({ name: 'hero', label: 'Hero', kinds: ['image'] })]
 * ```
 */
export function assetField(options: AssetFieldOptions): Field {
  return {
    name: options.name,
    label: options.label,
    type: 'asset',
    ...(options.many ? { many: true } : {}),
    ...(options.required !== undefined ? { required: options.required } : {}),
    ...(options.kinds ? { kinds: [...options.kinds] } : {}),
    ...(options.description ? { description: options.description } : {}),
    ...(options.index ? { index: options.index } : {}),
  }
}

/** The keys of a plugin's definition part. */
export const PLUGIN_DEFINITION_KEYS = [
  'name',
  'collections',
  'adminNav',
  'routes',
  'adminRoutes',
] as const

/** The keys of a plugin's runtime part. */
export const PLUGIN_RUNTIME_KEYS = [
  'blockTypes',
  'fieldTypes',
  'ops',
  'eventHandlers',
  'onEvent',
] as const

/**
 * The definition part of a plugin: its name, collections, admin nav, and
 * routes. Pure data, so it can sit in `cms.definition.ts`
 * (`defineCmsDefinition({ plugins })`). Pair it with its ops and event
 * handlers in `definePlugin({ definition, runtime })`.
 *
 * ```ts
 * // analytics.definition.ts
 * export const analyticsDefinition = definePluginDefinition({
 *   name: 'analytics',
 *   collections: [pageView],
 *   adminNav: [{ label: 'Analytics', to: '/analytics' }],
 * })
 * ```
 */
export function definePluginDefinition<
  const TCollections extends ReadonlyArray<Collection> = readonly [],
>(
  definition: CmsPluginDefinition<TCollections>,
): CmsPluginDefinition<TCollections> {
  for (const key of PLUGIN_RUNTIME_KEYS) {
    if (Reflect.get(definition, key) !== undefined) {
      throw new TypeError(
        `definePluginDefinition: \`${key}\` belongs to the plugin's runtime; ` +
          'pass it as `definePlugin({ definition, runtime: { ' +
          key +
          ' } })`.',
      )
    }
  }
  return definition
}
