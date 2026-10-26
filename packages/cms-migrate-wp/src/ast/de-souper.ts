import type { JsonValue } from '@tanstack/cms-core'
import type { DeSoupBlock, DeSoupResult, ShortcodeSkillTrigger } from '../types'

export interface DeSoupOptions {
  /** Map of legacy URL -> canonical TanStack media URL. */
  mediaUrlMap?: ReadonlyMap<string, string> | Record<string, string>
  /** Map of attachment WP ID -> URL (for [gallery ids="..."] resolution). */
  attachmentUrlById?: ReadonlyMap<number, string> | Record<number, string>
  /** Site origin to rewrite absolute internal links to relative paths. */
  siteOrigin?: string
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  trade: '™',
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&([a-z]+);/gi, (full, name: string) => {
      const mapped = NAMED_ENTITIES[name.toLowerCase()]
      return mapped !== undefined ? mapped : full
    })
}

function getAttr(tagAttrs: string, name: string): string {
  const re = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`]+))',
    'i',
  )
  const m = re.exec(tagAttrs)
  return decodeHtmlEntities(m?.[1] ?? m?.[2] ?? m?.[3] ?? '')
}

function isReadonlyMap<K, V>(
  value: ReadonlyMap<K, V> | Record<string | number, V>,
): value is ReadonlyMap<K, V> {
  return value instanceof Map
}

function resolveMediaUrl(
  rawUrl: string,
  mediaUrlMap?: ReadonlyMap<string, string> | Record<string, string>,
): string {
  const clean = decodeHtmlEntities(rawUrl.trim())
  if (!mediaUrlMap) return clean
  if (isReadonlyMap(mediaUrlMap)) {
    return mediaUrlMap.get(clean) ?? clean
  }
  return mediaUrlMap[clean] ?? clean
}

function parseShortcodeAttrs(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'\]]+))/g
  let m: RegExpExecArray | null
  while ((m = re.exec(attrString)) !== null) {
    const key = m[1]
    const val = m[2] ?? m[3] ?? m[4] ?? ''
    if (key) {
      attrs[key] = decodeHtmlEntities(val)
    }
  }
  return attrs
}

function slugifyFormTitle(
  title: string | undefined,
  fallbackId: string,
): string {
  if (!title) return fallbackId ? `form-${fallbackId}` : 'contact-us'
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return slug || 'contact-us'
}

/**
 * Extracts semantic HTML from an Elementor `_elementor_data` JSON widget tree
 * when elements exist in postmeta that are not duplicated in `<content:encoded>`.
 */
export function extractElementorDataHtml(elementorData: unknown): string {
  let parsed: unknown = elementorData
  if (typeof elementorData === 'string') {
    const trimmed = elementorData.trim()
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return ''
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return ''
    }
  }

  const fragments: Array<string> = []
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) visit(child)
      return
    }
    const rec = node as Record<string, unknown>
    const widgetType =
      typeof rec.widgetType === 'string' ? rec.widgetType : undefined
    const settings =
      rec.settings &&
      typeof rec.settings === 'object' &&
      !Array.isArray(rec.settings)
        ? (rec.settings as Record<string, unknown>)
        : undefined

    if (widgetType && settings) {
      if (widgetType === 'heading' && typeof settings.title === 'string') {
        const tag =
          typeof settings.header_size === 'string' &&
          /^h[1-6]$/i.test(settings.header_size)
            ? settings.header_size.toLowerCase()
            : 'h2'
        fragments.push(`<${tag}>${settings.title}</${tag}>`)
      } else if (
        widgetType === 'text-editor' &&
        typeof settings.editor === 'string'
      ) {
        fragments.push(settings.editor)
      } else if (widgetType === 'button' && typeof settings.text === 'string') {
        const urlObj =
          settings.link &&
          typeof settings.link === 'object' &&
          !Array.isArray(settings.link)
            ? (settings.link as Record<string, unknown>)
            : undefined
        const href =
          typeof urlObj?.url === 'string'
            ? urlObj.url
            : typeof settings.url === 'string'
              ? settings.url
              : '#'
        fragments.push(`<p><a href="${href}">${settings.text}</a></p>`)
      }
    }

    if (Array.isArray(rec.elements)) {
      for (const el of rec.elements) visit(el)
    }
  }

  visit(parsed)
  return fragments.join('\n')
}

/**
 * Strips page-builder wrapper `<div>` and `<span>` soup (Elementor, Divi,
 * WPBakery, BeaverBuilder, Gutenberg block wrappers) while preserving semantic children.
 */
export function collapseDivSoup(html: string): string {
  let out = html
    // Remove <style>, <script>, and comments (except Gutenberg comments handled earlier)
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')

  // Iteratively strip wrapper divs and spans (handles 14+ levels of nested Elementor/Divi soup)
  const soupOpenRe =
    /<(?:div|span|section|article|header|footer|main|aside)\b[^>]*>/gi
  const soupCloseRe =
    /<\/(?:div|span|section|article|header|footer|main|aside)\s*>/gi
  out = out.replace(soupOpenRe, '\n').replace(soupCloseRe, '\n')
  return out
}

function convertTablesToGfm(html: string): string {
  return html.replace(
    /<table\b[^>]*>([\s\S]*?)<\/table>/gi,
    (_, tableInner: string) => {
      const rows: Array<Array<string>> = []
      const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
      let rm: RegExpExecArray | null
      while ((rm = rowRe.exec(tableInner)) !== null) {
        const cells: Array<string> = []
        const cellRe = /<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi
        let cm: RegExpExecArray | null
        while ((cm = cellRe.exec(rm[1] ?? '')) !== null) {
          cells.push(
            convertInlineHtml(cm[1] ?? '')
              .replace(/\s+/g, ' ')
              .replace(/\|/g, '\\|')
              .trim(),
          )
        }
        if (cells.length > 0) rows.push(cells)
      }
      if (rows.length === 0) return ''
      const header = rows[0] ?? []
      const cols = header.length
      const pad = (r: Array<string>) =>
        Array.from({ length: cols }, (__, i) => r[i] ?? '')
      const lines = [
        `| ${pad(header).join(' | ')} |`,
        `| ${header.map(() => '---').join(' | ')} |`,
        ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
      ]
      return `\n\n${lines.join('\n')}\n\n`
    },
  )
}

function convertListsToMarkdown(html: string): string {
  const leafListRe =
    /<(ul|ol)\b([^>]*)>((?:(?!<\/?(?:ul|ol)\b)[\s\S])*?)<\/\1>/i
  let s = html
  let guard = 0
  while (leafListRe.test(s) && guard++ < 50) {
    s = s.replace(
      leafListRe,
      (_, tag: string, attrs: string, inner: string) => {
        const ordered = tag.toLowerCase() === 'ol'
        const startAttr = Number.parseInt(getAttr(attrs, 'start') || '1', 10)
        const start = Number.isNaN(startAttr) ? 1 : startAttr
        const items: Array<string> = []
        const itemRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi
        let im: RegExpExecArray | null
        let idx = 0
        while ((im = itemRe.exec(inner)) !== null) {
          const bullet = ordered ? `${start + idx}. ` : '- '
          idx++
          const cleaned = convertInlineHtml(
            (im[1] ?? '').replace(/<\/?p\b[^>]*>/gi, '\n'),
          ).trim()
          const lines = cleaned.split('\n').filter((l) => l.trim() !== '')
          const head = lines[0] ?? ''
          const rest = lines.slice(1).map((l) => `  ${l}`)
          items.push([`${bullet}${head}`, ...rest].join('\n'))
        }
        return `\n${items.join('\n')}\n`
      },
    )
  }
  return s
}

function convertInlineHtml(
  html: string,
  options?: DeSoupOptions,
  collectedMedia?: Set<string>,
): string {
  let s = html

  // Convert <figure class="wp-block-video"> or standalone <video> to ![alt](url.mp4)
  s = s.replace(
    /<video\b([^>]*)>([\s\S]*?)<\/video>/gi,
    (_, attrs: string, inner: string) => {
      let src = getAttr(attrs, 'src')
      if (!src) {
        const sourceMatch = /<source\b([^>]*)\/?>/i.exec(inner)
        if (sourceMatch?.[1]) {
          src = getAttr(sourceMatch[1], 'src')
        }
      }
      if (!src) return ''
      collectedMedia?.add(decodeHtmlEntities(src.trim()))
      const resolved = resolveMediaUrl(src, options?.mediaUrlMap)
      const alt =
        getAttr(attrs, 'aria-label') || getAttr(attrs, 'title') || 'Video'
      return `![${alt.replace(/[[\]]/g, '')}](${resolved})`
    },
  )

  // Convert self-closing <video src="..." />
  s = s.replace(/<video\b([^>]*)\/>/gi, (_, attrs: string) => {
    const src = getAttr(attrs, 'src')
    if (!src) return ''
    collectedMedia?.add(decodeHtmlEntities(src.trim()))
    const resolved = resolveMediaUrl(src, options?.mediaUrlMap)
    const alt =
      getAttr(attrs, 'aria-label') || getAttr(attrs, 'title') || 'Video'
    return `![${alt.replace(/[[\]]/g, '')}](${resolved})`
  })

  // Convert <img ...> to ![alt](url)
  s = s.replace(/<img\b([^>]*)\/?>/gi, (_, attrs: string) => {
    const src = getAttr(attrs, 'src') || getAttr(attrs, 'data-src')
    if (!src) return ''
    collectedMedia?.add(decodeHtmlEntities(src.trim()))
    const resolved = resolveMediaUrl(src, options?.mediaUrlMap)
    const alt = getAttr(attrs, 'alt').replace(/[[\]]/g, '')
    return `![${alt}](${resolved})`
  })

  // Convert <iframe> embeds to clean markdown link so no raw HTML leaks
  s = s.replace(/<iframe\b([^>]*)>[\s\S]*?<\/iframe>/gi, (_, attrs: string) => {
    const src = getAttr(attrs, 'src')
    const title = getAttr(attrs, 'title') || 'Embedded media'
    return src ? `[${title}](${src})` : ''
  })

  // Inline code
  s = s.replace(
    /<code\b[^>]*>([\s\S]*?)<\/code>/gi,
    (_, inner: string) => `\`${decodeHtmlEntities(inner.trim())}\``,
  )

  // Bold / strong
  s = s.replace(
    /<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi,
    (_, __, inner: string) =>
      `**${convertInlineHtml(inner, options, collectedMedia).trim()}**`,
  )

  // Italic / em
  s = s.replace(
    /<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi,
    (_, __, inner: string) =>
      `*${convertInlineHtml(inner, options, collectedMedia).trim()}*`,
  )

  // Strikethrough
  s = s.replace(
    /<(del|s|strike)\b[^>]*>([\s\S]*?)<\/\1>/gi,
    (_, __, inner: string) =>
      `~~${convertInlineHtml(inner, options, collectedMedia).trim()}~~`,
  )

  // Links
  s = s.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi,
    (_, attrs: string, inner: string) => {
      let href = getAttr(attrs, 'href')
      if (options?.siteOrigin && href.startsWith(options.siteOrigin)) {
        href = href.slice(options.siteOrigin.length) || '/'
      }
      const label = convertInlineHtml(inner, options, collectedMedia).trim()
      return href ? `[${label}](${href})` : label
    },
  )

  // Strip any remaining unknown/inline HTML tags so output is 100% react-markdown v10 safe
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '')

  return decodeHtmlEntities(s)
}

function htmlFragmentToMarkdown(
  html: string,
  options?: DeSoupOptions,
  collectedMedia?: Set<string>,
): string {
  let s = collapseDivSoup(html)

  // Strip Gutenberg block comments inside fragment
  s = s.replace(/<!--\s*\/?wp:[\s\S]*?-->/g, '')
  s = s.replace(/<!--[\s\S]*?-->/g, '')

  // Protect fenced code blocks (<pre><code>...</code></pre>)
  const codeFences: Array<{ lang: string; code: string }> = []
  s = s.replace(
    /<pre\b[^>]*>\s*(?:<code\b([^>]*)>([\s\S]*?)<\/code>|([\s\S]*?))\s*<\/pre>/gi,
    (
      _,
      codeAttrs: string | undefined,
      codeInner: string | undefined,
      preInner: string | undefined,
    ) => {
      const cls = codeAttrs ? getAttr(codeAttrs, 'class') : ''
      const lang = /(?:language|lang)-([\w-]+)/i.exec(cls)?.[1] ?? ''
      const rawCode = decodeHtmlEntities(
        (codeInner ?? preInner ?? '').replace(/\r\n/g, '\n'),
      ).replace(/\n$/, '')
      const idx = codeFences.push({ lang, code: rawCode }) - 1
      return `\n\n__CMS_CODE_FENCE_${idx}__\n\n`
    },
  )

  // Tables
  s = convertTablesToGfm(s)

  // Figures (images & videos with optional figcaption)
  s = s.replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (_, inner: string) => {
    const capMatch = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(inner)
    const withoutCap = inner.replace(
      /<figcaption\b[^>]*>[\s\S]*?<\/figcaption>/gi,
      '',
    )
    const mediaMd = convertInlineHtml(
      withoutCap,
      options,
      collectedMedia,
    ).trim()
    const capMd = capMatch?.[1]
      ? `\n\n*${convertInlineHtml(capMatch[1], options, collectedMedia).trim()}*`
      : ''
    return `\n\n${mediaMd}${capMd}\n\n`
  })

  // Headings
  s = s.replace(
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_, level: string, inner: string) => {
      const hashes = '#'.repeat(Number.parseInt(level, 10))
      const text = convertInlineHtml(inner, options, collectedMedia)
        .replace(/\s+/g, ' ')
        .trim()
      return `\n\n${hashes} ${text}\n\n`
    },
  )

  // Blockquotes
  s = s.replace(
    /<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi,
    (_, inner: string) => {
      const text = convertInlineHtml(
        inner
          .replace(/<\/?p\b[^>]*>/gi, '\n')
          .replace(/<cite\b[^>]*>([\s\S]*?)<\/cite>/gi, '\n— $1'),
        options,
        collectedMedia,
      )
      const quoted = text
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `> ${l}`)
        .join('\n')
      return quoted ? `\n\n${quoted}\n\n` : ''
    },
  )

  // Lists
  s = convertListsToMarkdown(s)

  // Paragraphs
  s = s.replace(
    /<p\b[^>]*>([\s\S]*?)<\/p>/gi,
    (_, inner: string) =>
      `\n\n${convertInlineHtml(inner, options, collectedMedia).trim()}\n\n`,
  )

  // Horizontal rules & line breaks
  s = s.replace(/<hr\b[^>]*\/?>(?:<\/hr>)?/gi, '\n\n---\n\n')
  s = s.replace(/<br\b[^>]*\/?>/gi, '\n')

  // Remaining inline elements & tag stripping
  s = convertInlineHtml(s, options, collectedMedia)

  // Restore code fences
  s = s.replace(/__CMS_CODE_FENCE_(\d+)__/g, (_, idxStr: string) => {
    const fence = codeFences[Number.parseInt(idxStr, 10)]
    if (!fence) return ''
    return `\`\`\`${fence.lang}\n${fence.code}\n\`\`\``
  })

  return s
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const SHORTCODE_PLUGIN_MAP: Record<
  string,
  { pluginSlug: string; skillId: string }
> = {
  'contact-form-7': {
    pluginSlug: 'contact-form-7',
    skillId: '@tanstack/skill-forms-lead-capture',
  },
  wpforms: {
    pluginSlug: 'wpforms-lite',
    skillId: '@tanstack/skill-forms-lead-capture',
  },
  gravityform: {
    pluginSlug: 'gravityforms',
    skillId: '@tanstack/skill-forms-lead-capture',
  },
  gravityforms: {
    pluginSlug: 'gravityforms',
    skillId: '@tanstack/skill-forms-lead-capture',
  },
  ninja_form: {
    pluginSlug: 'ninja-forms',
    skillId: '@tanstack/skill-forms-lead-capture',
  },
}

/**
 * The "De-Souper" — transforms Gutenberg block comments, Elementor/Divi/WPBakery
 * div soup, inline images/videos, and plugin shortcodes into clean,
 * `react-markdown` v10-safe Markdown, `@tanstack/cms-core` Blocks, and Skill Triggers.
 */
export function deSoupWpContent(
  rawHtml: string,
  options?: DeSoupOptions,
): DeSoupResult {
  if (!rawHtml || !rawHtml.trim()) {
    return {
      markdown: '',
      blocks: [],
      skillTriggers: [],
      mediaUrls: [],
    }
  }

  const collectedMedia = new Set<string>()
  const skillTriggers: Array<ShortcodeSkillTrigger> = []
  const blocks: Array<DeSoupBlock> = []
  const markdownParts: Array<string> = []

  // Step 1: Expand [gallery ids="1,2,3"] shortcodes into image tags before parsing
  let working = rawHtml.replace(
    /\[gallery\b([^\]]*)\]/gi,
    (_, attrStr: string) => {
      const attrs = parseShortcodeAttrs(attrStr)
      const ids = (attrs.ids ?? '')
        .split(',')
        .map((id) => Number.parseInt(id.trim(), 10))
        .filter((n) => !Number.isNaN(n))
      const imgs: Array<string> = []
      for (const id of ids) {
        const mapOrRec = options?.attachmentUrlById
        const url = !mapOrRec
          ? undefined
          : isReadonlyMap(mapOrRec)
            ? mapOrRec.get(id)
            : mapOrRec[id]
        if (url) {
          imgs.push(`<img src="${url}" alt="Gallery image ${id}" />`)
        }
      }
      return imgs.join('\n\n')
    },
  )

  // Step 2: Extract Gutenberg structural blocks (`wp:acf/*`, `wp:columns`) into markers
  const structuralBlocks: Array<DeSoupBlock> = []
  working = working.replace(
    /<!--\s*wp:(acf\/[a-z0-9_-]+)\s+(\{[\s\S]*?\})\s*(?:\/-->|-->[\s\S]*?<!--\s*\/wp:\1\s*-->)/gi,
    (_, blockName: string, jsonAttrs: string) => {
      let parsedData: Record<string, JsonValue> = {}
      try {
        const parsed = JSON.parse(jsonAttrs) as {
          data?: Record<string, JsonValue>
        }
        parsedData = parsed.data ?? (parsed as Record<string, JsonValue>)
      } catch {
        parsedData = {}
      }
      const cleanData: Record<string, JsonValue> = {}
      for (const [k, v] of Object.entries(parsedData)) {
        if (!k.startsWith('_')) {
          cleanData[k] = v
        }
      }
      const idx =
        structuralBlocks.push({
          _type: blockName.replace('/', '_'),
          ...cleanData,
        }) - 1
      return `\n\n__CMS_STRUCTURAL_BLOCK_${idx}__\n\n`
    },
  )

  working = working.replace(
    /<!--\s*wp:columns\b[^>]*-->([\s\S]*?)<!--\s*\/wp:columns\s*-->/gi,
    (_, inner: string) => {
      const cols: Array<string> = []
      const colRe =
        /<!--\s*wp:column\b[^>]*-->([\s\S]*?)<!--\s*\/wp:column\s*-->/gi
      let cm: RegExpExecArray | null
      while ((cm = colRe.exec(inner)) !== null) {
        cols.push(htmlFragmentToMarkdown(cm[1] ?? '', options, collectedMedia))
      }
      const idx =
        structuralBlocks.push({
          _type: 'columns',
          left: cols[0] ?? '',
          right: cols.slice(1).join('\n\n'),
        }) - 1
      return `\n\n__CMS_STRUCTURAL_BLOCK_${idx}__\n\n`
    },
  )

  // Step 3: Intercept form shortcodes -> formEmbed blocks + Skill Triggers
  const shortcodeRe =
    /\[(contact-form-7|wpforms|gravityforms?|ninja_form)\b([^\]]*)\]/gi
  working = working.replace(
    shortcodeRe,
    (fullMatch, tag: string, attrStr: string) => {
      const lowerTag = tag.toLowerCase()
      const mapping = SHORTCODE_PLUGIN_MAP[lowerTag]
      if (!mapping) return ''
      const attrs = parseShortcodeAttrs(attrStr)
      const formId = attrs.id ?? attrs.form_id ?? '1'
      const formSlug = slugifyFormTitle(attrs.title, formId)
      const block: DeSoupBlock = {
        _type: 'formEmbed',
        formSlug,
        formId,
        ...(attrs.title ? { title: attrs.title } : {}),
      }
      skillTriggers.push({
        shortcode: fullMatch,
        pluginSlug: mapping.pluginSlug,
        skillId: mapping.skillId,
        attributes: attrs,
        block,
      })
      const idx = structuralBlocks.push(block) - 1
      return `\n\n__CMS_STRUCTURAL_BLOCK_${idx}__\n\n`
    },
  )

  // Strip any remaining unknown shortcodes `[shortcode ...]` (without breaking markdown links `[text](url)`)
  working = working.replace(
    /\[\/?[a-zA-Z][a-zA-Z0-9_-]*(?:\s+[^\]]*)?\](?!\()/g,
    '',
  )

  // Step 4: Convert HTML segments between structural blocks into clean Markdown & richText blocks
  const segments = working.split(/(__CMS_STRUCTURAL_BLOCK_\d+__)/g)
  for (const segment of segments) {
    const markerMatch = /^__CMS_STRUCTURAL_BLOCK_(\d+)__$/.exec(segment.trim())
    if (markerMatch) {
      const b = structuralBlocks[Number.parseInt(markerMatch[1] ?? '0', 10)]
      if (b) {
        blocks.push(b)
        if (b._type === 'columns') {
          const colMd = [b.left, b.right].filter(Boolean).join('\n\n')
          if (colMd) markdownParts.push(colMd)
        }
      }
      continue
    }

    const md = htmlFragmentToMarkdown(segment, options, collectedMedia)
    if (md) {
      markdownParts.push(md)
      blocks.push({
        _type: 'richText',
        markdown: md,
      })
    }
  }

  return {
    markdown: markdownParts.join('\n\n').trim(),
    blocks,
    skillTriggers,
    mediaUrls: Array.from(collectedMedia),
  }
}
