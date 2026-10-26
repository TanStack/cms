import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { maybePhpUnserialize } from './php-unserialize'
import type {
  WpAcfFieldDefinition,
  WpAcfFieldGroup,
  WpIrEntity,
  WpSiteMetadata,
  WpTaxonomyTerm,
} from '../types'

const decoder = new TextDecoder('utf-8')

function stripCdata(raw: string): string {
  const cdataMatch = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw)
  if (cdataMatch) {
    return cdataMatch[1] ?? ''
  }
  return raw
    .trim()
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function extractTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(
    `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`,
    'i',
  ).exec(block)
  return match?.[1] !== undefined ? stripCdata(match[1]).trim() : ''
}

function extractRawCdataTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(
    `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`,
    'i',
  ).exec(block)
  if (!match?.[1]) return ''
  const cdataMatch = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(match[1])
  return cdataMatch?.[1] !== undefined
    ? cdataMatch[1].trim()
    : stripCdata(match[1]).trim()
}

/**
 * Reconstructs ACF repeater arrays stored in flattened WordPress postmeta format:
 * e.g. `services = "2"`, `services_0_title = "Design"`, `services_1_title = "Build"`
 * -> `meta.services = [{ title: "Design" }, { title: "Build" }]`.
 */
export function collapseAcfFlattenedRepeaters(
  meta: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...meta }
  const candidateCounts = new Map<string, number>()

  for (const [key, val] of Object.entries(meta)) {
    if (key.startsWith('_')) continue
    const count =
      typeof val === 'number'
        ? val
        : typeof val === 'string' && /^\d+$/.test(val.trim())
          ? Number.parseInt(val.trim(), 10)
          : -1
    if (count > 0 && count <= 500) {
      // Check if either `_<key>` starts with `field_` or `<key>_0_` exists
      const hasFieldPointer =
        typeof meta[`_${key}`] === 'string' &&
        String(meta[`_${key}`]).startsWith('field_')
      const prefix0 = `${key}_0_`
      const hasRow0 = Object.keys(meta).some((k) => k.startsWith(prefix0))
      if (hasFieldPointer || hasRow0) {
        candidateCounts.set(key, count)
      }
    }
  }

  for (const [repeaterKey, rowCount] of candidateCounts.entries()) {
    const rows: Array<Record<string, unknown>> = []
    const consumedKeys: Array<string> = []
    const rowPattern = new RegExp(`^${repeaterKey}_(\\d+)_(.+)$`)

    for (let i = 0; i < rowCount; i++) {
      rows.push({})
    }

    for (const [k, v] of Object.entries(meta)) {
      const m = rowPattern.exec(k)
      if (!m) continue
      const rowIndex = Number.parseInt(m[1] ?? '0', 10)
      const subKey = m[2] ?? ''
      if (rowIndex >= 0 && rowIndex < rowCount && subKey) {
        const targetRow = rows[rowIndex]
        if (targetRow) {
          targetRow[subKey] = v
          consumedKeys.push(k)
          consumedKeys.push(`_${k}`)
        }
      }
    }

    if (consumedKeys.length > 0) {
      out[repeaterKey] = rows
      for (const k of consumedKeys) {
        delete out[k]
      }
    }
  }

  return out
}

function parseItemBlock(
  itemXml: string,
  authors: Record<
    string,
    { login: string; email: string; displayName: string }
  >,
): WpIrEntity {
  const wpId = Number.parseInt(extractTag(itemXml, 'wp:post_id') || '0', 10)
  const postType = extractTag(itemXml, 'wp:post_type') || 'post'
  const rawStatus = extractTag(itemXml, 'wp:status') || 'publish'
  const status: WpIrEntity['status'] =
    rawStatus === 'draft' || rawStatus === 'future' || rawStatus === 'private'
      ? rawStatus
      : 'publish'

  const title = extractTag(itemXml, 'title')
  const rawSlug = extractTag(itemXml, 'wp:post_name')
  const slug =
    rawSlug ||
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') ||
    `item-${wpId}`

  const creatorLogin = extractTag(itemXml, 'dc:creator')
  const authorInfo = authors[creatorLogin]
  const authorEmail =
    authorInfo?.email ||
    (creatorLogin.includes('@')
      ? creatorLogin
      : `${creatorLogin || 'admin'}@wordpress.local`)
  const authorName = authorInfo?.displayName || creatorLogin || 'Admin'

  const rawDate =
    extractTag(itemXml, 'wp:post_date_gmt') ||
    extractTag(itemXml, 'wp:post_date')
  const publishedAt =
    rawDate && !rawDate.startsWith('0000-00-00')
      ? rawDate.includes('T')
        ? rawDate
        : `${rawDate.replace(' ', 'T')}Z`
      : null

  const parentRaw = Number.parseInt(
    extractTag(itemXml, 'wp:post_parent') || '0',
    10,
  )
  const attachmentUrl = extractTag(itemXml, 'wp:attachment_url') || undefined

  const taxonomies: Array<WpTaxonomyTerm> = []
  const catRe = /<category\b([^>]*)>([\s\S]*?)<\/category>/gi
  let cm: RegExpExecArray | null
  while ((cm = catRe.exec(itemXml)) !== null) {
    const attrs = cm[1] ?? ''
    const domain = /domain=["']([^"']+)["']/i.exec(attrs)?.[1] ?? 'category'
    const name = stripCdata(cm[2] ?? '').trim()
    const termSlug =
      /nicename=["']([^"']+)["']/i.exec(attrs)?.[1] ??
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    if (name) {
      taxonomies.push({ domain, slug: termSlug, name })
    }
  }

  const rawMeta: Record<string, unknown> = {}
  const metaRe = /<wp:postmeta>([\s\S]*?)<\/wp:postmeta>/gi
  let pm: RegExpExecArray | null
  while ((pm = metaRe.exec(itemXml)) !== null) {
    const metaBlock = pm[1] ?? ''
    const key = extractTag(metaBlock, 'wp:meta_key')
    const rawVal = extractRawCdataTag(metaBlock, 'wp:meta_value')
    if (key) {
      rawMeta[key] = maybePhpUnserialize(rawVal)
    }
  }

  const meta = collapseAcfFlattenedRepeaters(rawMeta)

  return {
    wpId,
    postType,
    slug,
    status,
    publishedAt,
    authorEmail,
    authorName,
    title,
    rawContent: extractRawCdataTag(itemXml, 'content:encoded'),
    excerpt: extractRawCdataTag(itemXml, 'excerpt:encoded'),
    ...(parentRaw > 0 ? { parentWpId: parentRaw } : {}),
    ...(attachmentUrl ? { attachmentUrl } : {}),
    taxonomies,
    meta,
    legacyPermalink: extractTag(itemXml, 'link'),
  }
}

async function* toStringChunks(
  source:
    | AsyncIterable<string | Uint8Array>
    | ReadableStream<Uint8Array>
    | string,
): AsyncGenerator<string, void, void> {
  if (typeof source === 'string') {
    if (!source.trimStart().startsWith('<') && existsSync(source)) {
      const fileStream = createReadStream(source, { encoding: 'utf8' })
      for await (const chunk of fileStream) {
        yield String(chunk)
      }
      return
    }
    yield source
    return
  }

  if ('getReader' in source && typeof source.getReader === 'function') {
    const reader = source.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          yield decoder.decode(value, { stream: true })
        }
      }
      const tail = decoder.decode()
      if (tail) yield tail
    } finally {
      reader.releaseLock()
    }
    return
  }

  for await (const chunk of source as AsyncIterable<string | Uint8Array>) {
    if (typeof chunk === 'string') {
      yield chunk
    } else {
      yield decoder.decode(chunk, { stream: true })
    }
  }
}

/**
 * Streaming WXR parser that yields normalized `WpIrEntity` records one `<item>`
 * at a time without loading the full XML DOM into memory.
 */
export async function* streamWxrEntities(
  source:
    | AsyncIterable<string | Uint8Array>
    | ReadableStream<Uint8Array>
    | string,
  onSiteMetadata?: (site: WpSiteMetadata) => void,
): AsyncGenerator<WpIrEntity, WpSiteMetadata, void> {
  const site: WpSiteMetadata = {
    title: '',
    description: '',
    link: '',
    authors: {},
    acfFieldGroups: [],
    detectedPlugins: [],
  }
  const detectedPluginSet = new Set<string>()
  const acfGroupsById = new Map<number, WpAcfFieldGroup>()
  const acfFieldsByParent = new Map<number, Array<WpAcfFieldDefinition>>()
  const acfFieldsById = new Map<number, WpAcfFieldDefinition>()

  let buffer = ''
  let headerParsed = false

  for await (const chunk of toStringChunks(source)) {
    buffer += chunk

    if (!headerParsed) {
      const firstItemIdx = buffer.indexOf('<item')
      if (firstItemIdx !== -1) {
        const headerXml = buffer.slice(0, firstItemIdx)
        site.title = extractTag(headerXml, 'title')
        site.description = extractTag(headerXml, 'description')
        site.link =
          extractTag(headerXml, 'wp:base_blog_url') ||
          extractTag(headerXml, 'wp:base_site_url') ||
          extractTag(headerXml, 'link')

        const authorRe = /<wp:author>([\s\S]*?)<\/wp:author>/gi
        let am: RegExpExecArray | null
        while ((am = authorRe.exec(headerXml)) !== null) {
          const block = am[1] ?? ''
          const login = extractTag(block, 'wp:author_login')
          const email = extractTag(block, 'wp:author_email')
          const displayName =
            extractTag(block, 'wp:author_display_name') || login
          if (login) {
            site.authors[login] = { login, email, displayName }
          }
        }
        headerParsed = true
        buffer = buffer.slice(firstItemIdx)
      }
    }

    for (;;) {
      const itemStart = buffer.indexOf('<item')
      if (itemStart === -1) {
        if (headerParsed && buffer.length > 4096) {
          buffer = buffer.slice(-512)
        }
        break
      }
      const itemEnd = buffer.indexOf('</item>', itemStart)
      if (itemEnd === -1) {
        if (itemStart > 0) {
          buffer = buffer.slice(itemStart)
        }
        break
      }

      const itemXml = buffer.slice(itemStart, itemEnd + '</item>'.length)
      buffer = buffer.slice(itemEnd + '</item>'.length)

      const entity = parseItemBlock(itemXml, site.authors)

      // Detect plugins from postType & meta keys
      if (
        entity.postType === 'wpcf7_contact_form' ||
        entity.rawContent.includes('[contact-form-7')
      ) {
        detectedPluginSet.add('contact-form-7')
      }
      if (entity.rawContent.includes('[wpforms')) {
        detectedPluginSet.add('wpforms-lite')
      }
      if (
        Object.keys(entity.meta).some(
          (k) => k.startsWith('_yoast_wpseo_') || k.startsWith('rank_math_'),
        )
      ) {
        detectedPluginSet.add('wordpress-seo')
      }
      if (
        entity.postType === 'acf-field-group' ||
        entity.postType === 'acf-field' ||
        Object.keys(entity.meta).some(
          (k) =>
            k.startsWith('_') &&
            typeof entity.meta[k] === 'string' &&
            String(entity.meta[k]).startsWith('field_'),
        )
      ) {
        detectedPluginSet.add('advanced-custom-fields')
      }

      // Capture ACF field group definitions
      if (entity.postType === 'acf-field-group') {
        const unserializedContent = maybePhpUnserialize(entity.rawContent)
        const targetPostTypes: Array<string> = []
        if (
          unserializedContent &&
          typeof unserializedContent === 'object' &&
          !Array.isArray(unserializedContent)
        ) {
          const loc = (unserializedContent as Record<string, unknown>).location
          if (Array.isArray(loc)) {
            for (const group of loc) {
              if (Array.isArray(group)) {
                for (const rule of group) {
                  if (
                    rule &&
                    typeof rule === 'object' &&
                    (rule as Record<string, unknown>).param === 'post_type' &&
                    typeof (rule as Record<string, unknown>).value === 'string'
                  ) {
                    targetPostTypes.push(
                      String((rule as Record<string, unknown>).value),
                    )
                  }
                }
              }
            }
          }
        }
        acfGroupsById.set(entity.wpId, {
          id: entity.wpId,
          title: entity.title,
          targetPostTypes: targetPostTypes.length ? targetPostTypes : ['post'],
          fields: [],
        })
      } else if (entity.postType === 'acf-field') {
        const cfg = maybePhpUnserialize(entity.rawContent)
        const cfgObj =
          cfg && typeof cfg === 'object' && !Array.isArray(cfg)
            ? (cfg as Record<string, unknown>)
            : {}
        const fieldDef: WpAcfFieldDefinition = {
          key: entity.slug,
          name: entity.excerpt || entity.slug,
          label: entity.title || entity.excerpt || entity.slug,
          type: typeof cfgObj.type === 'string' ? cfgObj.type : 'text',
          required: Boolean(cfgObj.required),
          ...(cfgObj.choices &&
          typeof cfgObj.choices === 'object' &&
          !Array.isArray(cfgObj.choices)
            ? { choices: cfgObj.choices as Record<string, string> }
            : {}),
          ...(typeof cfgObj.post_type === 'string'
            ? { postType: cfgObj.post_type }
            : Array.isArray(cfgObj.post_type) &&
                typeof cfgObj.post_type[0] === 'string'
              ? { postType: String(cfgObj.post_type[0]) }
              : {}),
        }
        acfFieldsById.set(entity.wpId, fieldDef)
        if (entity.parentWpId) {
          const list = acfFieldsByParent.get(entity.parentWpId) ?? []
          list.push(fieldDef)
          acfFieldsByParent.set(entity.parentWpId, list)
        }
      }

      yield entity
    }
  }

  // Wire nested subFields (e.g. repeater/group sub-fields whose parentWpId is a parent acf-field)
  for (const [parentId, children] of acfFieldsByParent.entries()) {
    const parentField = acfFieldsById.get(parentId)
    if (parentField) {
      parentField.subFields = children
    }
  }
  for (const [groupId, group] of acfGroupsById.entries()) {
    group.fields = acfFieldsByParent.get(groupId) ?? []
    site.acfFieldGroups.push(group)
  }
  site.detectedPlugins = Array.from(detectedPluginSet)
  onSiteMetadata?.(site)
  return site
}

/**
 * Convenience helper to parse a WXR stream/string and collect both site metadata
 * and all `WpIrEntity` records, optionally writing `wp-ir.jsonl` on the fly.
 */
export async function parseWxrToIr(
  source:
    | AsyncIterable<string | Uint8Array>
    | ReadableStream<Uint8Array>
    | string,
  options?: { jsonlOutputPath?: string },
): Promise<{ site: WpSiteMetadata; entities: Array<WpIrEntity> }> {
  const entities: Array<WpIrEntity> = []
  let site: WpSiteMetadata = {
    title: '',
    description: '',
    link: '',
    authors: {},
    acfFieldGroups: [],
    detectedPlugins: [],
  }

  const outStream = options?.jsonlOutputPath
    ? createWriteStream(options.jsonlOutputPath, { encoding: 'utf8' })
    : null

  try {
    const gen = streamWxrEntities(source, (meta) => {
      site = meta
    })
    for await (const entity of gen) {
      entities.push(entity)
      if (outStream) {
        outStream.write(`${JSON.stringify(entity)}\n`)
      }
    }
  } finally {
    if (outStream) {
      await new Promise<void>((resolve, reject) => {
        outStream.end((err?: Error | null) => (err ? reject(err) : resolve()))
      })
    }
  }

  return { site, entities }
}
