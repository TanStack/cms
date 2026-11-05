import { dataFieldsSchema } from '@tanstack/cms-core'
import { seoMixinField } from '@tanstack/cms-skills'
import type { DataField } from '@tanstack/cms-core'
import type { CollectionBlueprint } from '@tanstack/cms-skills'
import type {
  InferredCollection,
  SchemaInferenceResult,
  WpAcfFieldDefinition,
  WpAcfFieldGroup,
  WpIrEntity,
} from '../types'

const INTERNAL_POST_TYPES = new Set([
  'attachment',
  'nav_menu_item',
  'acf-field-group',
  'acf-field',
  'revision',
  'wpcf7_contact_form',
  'custom_css',
  'customize_changeset',
  'wp_global_styles',
  'wp_navigation',
  'wp_template',
  'wp_template_part',
  'wp_block',
])

const WP_JUNK_META_KEYS = new Set([
  '_edit_lock',
  '_edit_last',
  '_wp_page_template',
  '_elementor_data',
  '_elementor_edit_mode',
  '_elementor_version',
  '_elementor_template_type',
  '_elementor_css',
  '_wp_old_slug',
  '_wp_trash_meta_status',
  '_wp_trash_meta_time',
  '_pingme',
  '_encloseme',
  '_thumbnail_id',
])

const RESERVED_FIELD_NAMES = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'id',
  'published',
  'slug',
  'locale',
  'publishAt',
  'unpublishAt',
  'translationOf',
  'translations',
])

export function isIgnoredWpMetaKey(key: string): boolean {
  if (!key) return true
  if (WP_JUNK_META_KEYS.has(key)) return true
  if (key.startsWith('_')) return true
  if (key.startsWith('rank_math_')) return true
  if (key.startsWith('yoast_wpseo_')) return true
  return false
}

function sanitizeFieldName(raw: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^[^A-Za-z]+/, '')
    .slice(0, 60)
  const candidate = cleaned || 'custom_field'
  if (RESERVED_FIELD_NAMES.has(candidate)) {
    return `wp_${candidate}`
  }
  return candidate
}

export function sanitizeCollectionName(postType: string): string {
  if (postType === 'page') return 'pages'
  if (postType === 'post') return 'posts'
  const cleaned = postType
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 60)
  const candidate = cleaned || 'custom_items'
  if (
    RESERVED_FIELD_NAMES.has(candidate) ||
    ['shop', 'reports', 'interfaces'].includes(candidate)
  ) {
    return `wp_${candidate}`
  }
  return candidate
}

function humanizeLabel(slugOrName: string): string {
  return (
    slugOrName
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || 'Item'
  )
}

function mapAcfFieldToDataField(
  acf: WpAcfFieldDefinition,
  entitySlugById: ReadonlyMap<number, string>,
  entitiesByPostType: ReadonlyMap<string, Array<WpIrEntity>>,
): DataField {
  const name = sanitizeFieldName(acf.name || acf.key)
  const label = acf.label || humanizeLabel(name)

  switch (acf.type) {
    case 'number':
    case 'range':
      return { name, label, type: 'number', defaultValue: 0 }
    case 'true_false':
      return { name, label, type: 'boolean', defaultValue: false }
    case 'date_picker':
      return { name, label, type: 'date' }
    case 'date_time_picker':
      return { name, label, type: 'datetime' }
    case 'email':
      return { name, label, type: 'email' }
    case 'url':
    case 'image':
    case 'file':
      return { name, label, type: 'url' }
    case 'wysiwyg':
      return { name, label, type: 'markdown', defaultValue: '' }
    case 'textarea':
      return { name, label, type: 'textarea', defaultValue: '' }
    case 'relationship': {
      const targetEntities = acf.postType
        ? (entitiesByPostType.get(acf.postType) ?? [])
        : []
      const targetSlugs = targetEntities.map((e) => e.slug).filter(Boolean)
      const fallbackSlugs = Array.from(entitySlugById.values()).slice(0, 50)
      const options = Array.from(
        new Set(targetSlugs.length > 0 ? targetSlugs : fallbackSlugs),
      )
      return {
        name,
        label,
        type: 'multiselect',
        options: options.length > 0 ? options : ['default'],
        defaultValue: [],
      }
    }
    case 'post_object': {
      return { name, label, type: 'text', defaultValue: '' }
    }
    case 'select':
    case 'radio':
    case 'button_group': {
      const options = acf.choices ? Object.keys(acf.choices) : ['default']
      const distinct = Array.from(new Set(options.filter(Boolean)))
      return {
        name,
        label,
        type: 'select',
        options: distinct.length > 0 ? distinct : ['default'],
      }
    }
    case 'checkbox': {
      const options = acf.choices ? Object.keys(acf.choices) : ['default']
      const distinct = Array.from(new Set(options.filter(Boolean)))
      return {
        name,
        label,
        type: 'multiselect',
        options: distinct.length > 0 ? distinct : ['default'],
        defaultValue: [],
      }
    }
    case 'repeater':
    case 'flexible_content': {
      const subFields = (acf.subFields ?? []).map((sf) =>
        mapAcfFieldToDataField(sf, entitySlugById, entitiesByPostType),
      )
      return {
        name,
        label,
        type: 'array',
        fields:
          subFields.length > 0
            ? subFields
            : [
                {
                  name: 'value',
                  label: 'Value',
                  type: 'text',
                  defaultValue: '',
                },
              ],
      }
    }
    case 'group': {
      const subFields = (acf.subFields ?? []).map((sf) =>
        mapAcfFieldToDataField(sf, entitySlugById, entitiesByPostType),
      )
      return {
        name,
        label,
        type: 'group',
        fields:
          subFields.length > 0
            ? subFields
            : [
                {
                  name: 'value',
                  label: 'Value',
                  type: 'text',
                  defaultValue: '',
                },
              ],
      }
    }
    default:
      return { name, label, type: 'text', defaultValue: '' }
  }
}

function inferFieldFromSamples(
  rawName: string,
  samples: ReadonlyArray<unknown>,
  attachmentIds: ReadonlySet<number>,
  entitySlugById: ReadonlyMap<number, string>,
): DataField {
  const name = sanitizeFieldName(rawName)
  const label = humanizeLabel(rawName)
  const nonNull = samples.filter(
    (v) => v !== null && v !== undefined && v !== '',
  )

  if (nonNull.length === 0) {
    return { name, label, type: 'text', defaultValue: '' }
  }

  // 1. Nested array of objects -> array with fields
  if (nonNull.every((v) => Array.isArray(v))) {
    const allItems = nonNull.flatMap((v) => (Array.isArray(v) ? v : []))
    const objItems = allItems.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item),
    )
    if (objItems.length > 0) {
      const childKeys = Array.from(
        new Set(objItems.flatMap((obj) => Object.keys(obj))),
      ).filter((k) => !k.startsWith('_'))
      const childFields: Array<DataField> = childKeys.map((ck) =>
        inferFieldFromSamples(
          ck,
          objItems.map((o) => o[ck]),
          attachmentIds,
          entitySlugById,
        ),
      )
      return {
        name,
        label,
        type: 'array',
        fields:
          childFields.length > 0
            ? childFields
            : [
                {
                  name: 'value',
                  label: 'Value',
                  type: 'text',
                  defaultValue: '',
                },
              ],
      }
    }
    const strItems = Array.from(
      new Set(
        allItems
          .map((item) => {
            const rawStr = String(item).trim()
            const numId = Number.parseInt(rawStr, 10)
            if (!Number.isNaN(numId) && entitySlugById.has(numId)) {
              return entitySlugById.get(numId) ?? rawStr
            }
            return rawStr
          })
          .filter(Boolean),
      ),
    ).slice(0, 50)
    if (strItems.length > 0) {
      return {
        name,
        label,
        type: 'multiselect',
        options: strItems,
        defaultValue: [],
      }
    }
  }

  // 2. Nested plain objects -> group with fields
  if (
    nonNull.every(
      (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v),
    )
  ) {
    const objs = nonNull as Array<Record<string, unknown>>
    const childKeys = Array.from(
      new Set(objs.flatMap((obj) => Object.keys(obj))),
    ).filter((k) => !k.startsWith('_'))
    const childFields: Array<DataField> = childKeys.map((ck) =>
      inferFieldFromSamples(
        ck,
        objs.map((o) => o[ck]),
        attachmentIds,
        entitySlugById,
      ),
    )
    if (childFields.length > 0) {
      return {
        name,
        label,
        type: 'group',
        fields: childFields,
      }
    }
  }

  // 3. Booleans
  if (nonNull.every((v) => typeof v === 'boolean')) {
    return { name, label, type: 'boolean', defaultValue: false }
  }

  // 4. Numbers or Attachment IDs
  if (
    nonNull.every(
      (v) =>
        typeof v === 'number' ||
        (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v.trim())),
    )
  ) {
    const nums = nonNull.map((v) => Number(v))
    const looksLikeMediaField =
      /(?:image|photo|avatar|logo|banner|thumbnail|media|icon|gallery)/i.test(
        rawName,
      ) && nums.some((n) => attachmentIds.has(n))
    if (looksLikeMediaField) {
      return { name, label, type: 'url' }
    }
    return { name, label, type: 'number', defaultValue: 0 }
  }

  // 5. Strings -> Date, Datetime, Email, URL/Media, Markdown, or Text
  const strings = nonNull.map((v) => String(v).trim())

  if (strings.every((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))) {
    return { name, label, type: 'date' }
  }

  if (
    strings.every((s) =>
      /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(
        s,
      ),
    )
  ) {
    return { name, label, type: 'datetime' }
  }

  if (strings.every((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))) {
    return { name, label, type: 'email' }
  }

  if (
    strings.every(
      (s) =>
        /^https?:\/\//i.test(s) ||
        s.startsWith('/api/media/') ||
        s.includes('/wp-content/uploads/'),
    )
  ) {
    return { name, label, type: 'url' }
  }

  if (
    strings.some(
      (s) => s.length > 140 || /<\/?[a-z][\s\S]*>/i.test(s) || s.includes('\n'),
    )
  ) {
    return { name, label, type: 'markdown', defaultValue: '' }
  }

  return { name, label, type: 'text', defaultValue: '' }
}

const ROLE_KEYS = [
  'imageField',
  'summaryField',
  'bylineField',
  'bodyField',
  'dateField',
] as const

function generateFieldCode(field: DataField, indent = 6): string {
  const pad = ' '.repeat(indent)
  if (field.type === 'date' || field.type === 'datetime') {
    return `${pad}${field.name}: field.date({ label: ${JSON.stringify(field.label)} }),`
  }
  if (
    field.type === 'url' &&
    /(?:image|hero|photo|media|thumbnail|banner|logo|ogImage)/i.test(field.name)
  ) {
    return `${pad}${field.name}: field.media({ label: ${JSON.stringify(field.label)} }),`
  }
  if (field.type === 'markdown') {
    return `${pad}${field.name}: field.markdown({ label: ${JSON.stringify(field.label)}, media: true }),`
  }
  if (field.type === 'array' && field.fields) {
    const inner = field.fields
      .map((f) => generateFieldCode(f, indent + 4))
      .join('\n')
    return `${pad}${field.name}: field.array(field.object({\n${inner}\n${pad}})),`
  }
  if (field.type === 'group' && field.fields) {
    const inner = field.fields
      .map((f) => generateFieldCode(f, indent + 4))
      .join('\n')
    return `${pad}${field.name}: field.object({\n${inner}\n${pad}}),`
  }
  return `${pad}${field.name}: field.${field.type}({ label: ${JSON.stringify(field.label)} }),`
}

function deriveCf7CollectionName(title: string, slug: string): string {
  const lower = (title || slug).toLowerCase()
  const requestMatch = /request\s+(?:a\s+|an\s+)?([a-z0-9_-]+)/i.exec(lower)
  if (requestMatch?.[1]) {
    return sanitizeCollectionName(`${requestMatch[1]}_requests`)
  }
  return sanitizeCollectionName(`${slug || title || 'form'}_submissions`)
}

/**
 * Parses Contact Form 7 `_form` postmeta tags (e.g.
 * `[text* your-name] [email* your-email] [select service "Web Design" "SEO"] [textarea your-message]`)
 * into a typed collection schema when `_form` is present on a `wpcf7_contact_form` entity.
 */
export function parseCf7FormEntityToCollection(
  entity: WpIrEntity,
): InferredCollection | null {
  const rawForm =
    typeof entity.meta._form === 'string' ? entity.meta._form.trim() : ''
  if (!rawForm) return null

  const collectionName = deriveCf7CollectionName(entity.title, entity.slug)
  const label = humanizeLabel(collectionName)
  const fieldsByName = new Map<string, DataField>()
  const addField = (f: DataField) => {
    if (!fieldsByName.has(f.name)) {
      fieldsByName.set(f.name, f)
    }
  }

  addField({
    name: 'title',
    label: 'Lead Summary',
    type: 'text',
    required: true,
  })

  const tagRe =
    /\[\s*(text|email|url|tel|number|date|textarea|select|checkbox|radio)(\*?)\s+([a-zA-Z0-9_-]+)([^\]]*)\]/gi
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(rawForm)) !== null) {
    const rawType = (m[1] ?? 'text').toLowerCase()
    const required = m[2] === '*'
    const rawName = m[3] ?? 'field'
    const rest = m[4] ?? ''
    const name = sanitizeFieldName(rawName)
    const fieldLabel = humanizeLabel(rawName)

    const quotedOptions: Array<string> = []
    const optRe = /"([^"]+)"|'([^']+)'/g
    let om: RegExpExecArray | null
    while ((om = optRe.exec(rest)) !== null) {
      const opt = (om[1] ?? om[2] ?? '').trim()
      if (opt) quotedOptions.push(opt)
    }

    if (rawType === 'email') {
      addField({ name, label: fieldLabel, type: 'email', required })
    } else if (rawType === 'url') {
      addField({ name, label: fieldLabel, type: 'url', required })
    } else if (rawType === 'number') {
      addField({
        name,
        label: fieldLabel,
        type: 'number',
        required,
        defaultValue: 0,
      })
    } else if (rawType === 'date') {
      addField({ name, label: fieldLabel, type: 'date', required })
    } else if (rawType === 'textarea') {
      addField({
        name,
        label: fieldLabel,
        type: 'textarea',
        required,
        ...(required ? {} : { defaultValue: '' }),
      })
    } else if (rawType === 'select' || rawType === 'radio') {
      addField({
        name,
        label: fieldLabel,
        type: 'select',
        required,
        options: quotedOptions.length > 0 ? quotedOptions : ['default'],
      })
    } else if (rawType === 'checkbox') {
      addField({
        name,
        label: fieldLabel,
        type: 'multiselect',
        required,
        options: quotedOptions.length > 0 ? quotedOptions : ['default'],
        defaultValue: [],
      })
    } else {
      addField({
        name,
        label: fieldLabel,
        type: 'text',
        required,
        ...(required ? {} : { defaultValue: '' }),
      })
    }
  }

  addField({
    name: 'status',
    label: 'Lead Status',
    type: 'select',
    options: ['new', 'contacted', 'qualified', 'archived'],
    defaultValue: 'new',
  })
  addField({
    name: 'published',
    label: 'Published',
    type: 'boolean',
    defaultValue: false,
  })

  const validatedFields = dataFieldsSchema.parse(
    Array.from(fieldsByName.values()),
  )

  return {
    postType: entity.postType,
    collectionName,
    label,
    titleField: 'title',
    routePrefix: `/c/${collectionName}`,
    fields: validatedFields,
  }
}

/**
 * Stage 2a: Reverse-engineers ACF field groups and runs statistical type inference
 * across all `WpIrEntity` records to emit both `app/base` dynamic collection blueprints
 * and static `cms.config.ts` code.
 */
export function inferSchemasFromWpEntities(
  entities: ReadonlyArray<WpIrEntity>,
  acfFieldGroups: ReadonlyArray<WpAcfFieldGroup> = [],
): SchemaInferenceResult {
  const attachmentIds = new Set<number>()
  const entitySlugById = new Map<number, string>()
  const byPostType = new Map<string, Array<WpIrEntity>>()
  const cf7FormEntities: Array<WpIrEntity> = []

  for (const entity of entities) {
    if (entity.postType === 'attachment') {
      attachmentIds.add(entity.wpId)
      continue
    }
    if (
      entity.postType === 'wpcf7_contact_form' &&
      typeof entity.meta._form === 'string'
    ) {
      cf7FormEntities.push(entity)
      continue
    }
    if (INTERNAL_POST_TYPES.has(entity.postType)) {
      continue
    }
    if (entity.wpId && entity.slug) {
      entitySlugById.set(entity.wpId, entity.slug)
    }
    const group = byPostType.get(entity.postType) ?? []
    group.push(entity)
    byPostType.set(entity.postType, group)
  }

  const collections: Array<InferredCollection> = []
  const baseBlueprints: Array<CollectionBlueprint> = []

  for (const [postType, items] of byPostType.entries()) {
    const collectionName = sanitizeCollectionName(postType)
    const label = humanizeLabel(collectionName)
    const routePrefix =
      postType === 'page'
        ? '/p'
        : postType === 'post'
          ? '/post'
          : `/c/${collectionName}`

    const fieldsByName = new Map<string, DataField>()
    const addField = (f: DataField) => {
      if (!fieldsByName.has(f.name)) {
        fieldsByName.set(f.name, f)
      }
    }

    // Core CMS fields
    addField({
      name: 'title',
      label: 'Title',
      type: 'text',
      required: true,
    })
    addField({
      name: 'wpSlug',
      label: 'URL Slug',
      type: 'text',
      defaultValue: '',
    })
    addField({
      name: 'excerpt',
      label: 'Excerpt',
      type: 'textarea',
      defaultValue: '',
    })
    addField({
      name: 'body',
      label: 'Content',
      type: 'markdown',
      defaultValue: '',
    })
    addField({
      name: 'author',
      label: 'Author',
      type: 'text',
      defaultValue: '',
    })

    if (items.some((item) => item.publishedAt)) {
      addField({
        name: 'publishedDate',
        label: 'Published Date',
        type: 'datetime',
      })
    }

    if (items.some((item) => item.meta._thumbnail_id !== undefined)) {
      addField({
        name: 'featuredImage',
        label: 'Featured Image',
        type: 'url',
      })
    }

    // Taxonomies (categories, tags, custom domains)
    const termsByDomain = new Map<string, Set<string>>()
    for (const item of items) {
      for (const tax of item.taxonomies) {
        const set = termsByDomain.get(tax.domain) ?? new Set<string>()
        if (tax.slug) set.add(tax.slug)
        termsByDomain.set(tax.domain, set)
      }
    }
    for (const [domain, slugs] of termsByDomain.entries()) {
      const options = Array.from(slugs)
      if (options.length === 0) continue
      const fieldName =
        domain === 'category'
          ? 'categories'
          : domain === 'post_tag'
            ? 'tags'
            : sanitizeFieldName(domain)
      addField({
        name: fieldName,
        label: humanizeLabel(fieldName),
        type: 'multiselect',
        options,
        defaultValue: [],
      })
    }

    // 1. Apply exact ACF field group definitions targeting this postType
    for (const group of acfFieldGroups) {
      if (group.targetPostTypes.includes(postType)) {
        for (const acfField of group.fields) {
          addField(mapAcfFieldToDataField(acfField, entitySlugById, byPostType))
        }
      }
    }

    // 2. Statistical Type Inference across all meta keys of this postType
    const metaKeySamples = new Map<string, Array<unknown>>()
    for (const item of items) {
      for (const [key, val] of Object.entries(item.meta)) {
        if (isIgnoredWpMetaKey(key)) continue
        const list = metaKeySamples.get(key) ?? []
        list.push(val)
        metaKeySamples.set(key, list)
      }
    }

    for (const [rawKey, samples] of metaKeySamples.entries()) {
      const candidateName = sanitizeFieldName(rawKey)
      if (fieldsByName.has(candidateName)) continue
      addField(
        inferFieldFromSamples(rawKey, samples, attachmentIds, entitySlugById),
      )
    }

    // 3. Always attach the nested SEO group mixin & published flag
    addField(seoMixinField)
    addField({
      name: 'published',
      label: 'Published',
      type: 'boolean',
      defaultValue: false,
    })

    const validatedFields = dataFieldsSchema.parse(
      Array.from(fieldsByName.values()),
    )

    const roles = {
      ...(fieldsByName.has('featuredImage')
        ? { imageField: 'featuredImage' }
        : {}),
      summaryField: 'excerpt',
      bylineField: 'author',
      bodyField: 'body',
      ...(fieldsByName.has('publishedDate')
        ? { dateField: 'publishedDate' }
        : {}),
    }

    collections.push({
      postType,
      collectionName,
      label,
      titleField: 'title',
      ...roles,
      routePrefix,
      fields: validatedFields,
    })

    baseBlueprints.push({
      name: collectionName,
      label,
      titleField: 'title',
      ...roles,
      fields: validatedFields,
    })
  }

  for (const cf7Entity of cf7FormEntities) {
    const parsedCol = parseCf7FormEntityToCollection(cf7Entity)
    if (
      parsedCol &&
      !collections.some((c) => c.collectionName === parsedCol.collectionName)
    ) {
      collections.push(parsedCol)
      baseBlueprints.push({
        name: parsedCol.collectionName,
        label: parsedCol.label,
        titleField: parsedCol.titleField,
        fields: parsedCol.fields,
      })
    }
  }

  const collectionCodeBlocks = collections.map((col) => {
    const fieldsCode = col.fields.map((f) => generateFieldCode(f, 6)).join('\n')
    return `  defineCollection({
    name: ${JSON.stringify(col.collectionName)},
    label: ${JSON.stringify(col.label)},
    titleField: 'title',
${ROLE_KEYS.filter((k) => col[k])
  .map((k) => `    ${k}: ${JSON.stringify(col[k])},\n`)
  .join('')}    fields: {
${fieldsCode}
    },
  }),`
  })

  const cmsConfigCode = `import { defineCms, defineCollection } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
${collectionCodeBlocks.join('\n')}
  ],
})
`

  return {
    collections,
    baseBlueprints,
    cmsConfigCode,
  }
}
