/**
 * Framework-agnostic UI helpers shared across `@tanstack/cms-ui-react`,
 * `@tanstack/cms-ui-svelte`, and custom view layers:
 * - Responsive media `srcSet` & `<img>` attribute generation
 * - Docs sidebar tree builder (`buildDocsSidebarTree`)
 * - Safe Markdown-to-HTML and Block-to-HTML rendering for non-JSX frameworks
 * - Reactive `CmsAuthStore` implementing the standard `subscribe` store contract
 */
import { Store } from '@tanstack/store'
import { blockTypeMap } from '../schema'
import { canAccessCollection, hasPermission } from './access'
import { DEFAULT_UNCONFIGURED_SESSION, normalizeSession } from './auth'
import { getCmsConfig } from '../config'

export type { Store } from '@tanstack/store'
import type { Block, BlockType, Field } from '../schema'
import type { CollectionAction, Permission } from './access'
import type { CmsAiCapabilities, CmsSession, CmsSessionInput } from './auth'

// --- Media URL & responsive srcSet ------------------------------------------

const SRCSET_WIDTHS = [384, 640, 828, 1200, 1920]

export function isCmsMediaUrl(src: string): boolean {
  return src.startsWith('/api/media/')
}

export function withMediaParams(
  src: string,
  params: Record<string, string | number>,
): string {
  const qs = new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v)]),
  )
  return `${src}${src.includes('?') ? '&' : '?'}${qs}`
}

export function mediaSrcSet(src: string, maxWidth = 1920): string | undefined {
  if (!isCmsMediaUrl(src)) return undefined
  return SRCSET_WIDTHS.filter((w) => w <= maxWidth)
    .map((w) => `${withMediaParams(src, { w, format: 'auto' })} ${w}w`)
    .join(', ')
}

export interface MediaImgOptions {
  src: string
  alt?: string
  className?: string
  width?: number
  sizes?: string
  priority?: boolean
}

export interface MediaImgAttributes {
  src: string
  srcset?: string
  sizes?: string
  alt: string
  class?: string
  loading: 'eager' | 'lazy'
  decoding: 'async'
  fetchpriority?: 'high'
}

/** Compute standard HTML `<img>` attributes for a CMS media URL. */
export function mediaImgAttrs(options: MediaImgOptions): MediaImgAttributes {
  const srcset = mediaSrcSet(
    options.src,
    options.width ? options.width * 2 : undefined,
  )
  return {
    src: options.src,
    ...(srcset
      ? {
          srcset,
          sizes:
            options.sizes ?? (options.width ? `${options.width}px` : '100vw'),
        }
      : {}),
    alt: options.alt ?? '',
    ...(options.className ? { class: options.className } : {}),
    loading: options.priority ? 'eager' : 'lazy',
    decoding: 'async',
    ...(options.priority ? { fetchpriority: 'high' } : {}),
  }
}

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv)(?:[?#].*)?$/i

/** True when a markdown image URL points at an embeddable video file. */
export function isVideoUrl(src?: string | null): src is string {
  return typeof src === 'string' && VIDEO_EXT.test(src)
}

// --- Docs navigation tree ---------------------------------------------------

export interface NavItem {
  id: string
  label: string
}

export interface DocPage {
  id: string
  title: string
  slug: string
  sidebarLabel: string
  sidebarOrder: number
  published: boolean
}

export interface DocsSidebarGroup {
  key: string
  label: string
  pages: Array<DocPage>
}

const GROUP_LABELS: Record<string, string> = {
  start: 'Start here',
}

const GROUP_ORDER = ['start', 'guides', 'guide', 'reference', 'api']

function groupRank(key: string): number {
  const i = GROUP_ORDER.indexOf(key)
  return i === -1 ? GROUP_ORDER.length : i
}

function groupLabel(segment: string): string {
  if (GROUP_LABELS[segment]) return GROUP_LABELS[segment]
  return segment.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Build the grouped, ordered sidebar tree, excluding the home page (slug `/`). */
export function buildDocsSidebarTree(
  pages: ReadonlyArray<DocPage>,
): Array<DocsSidebarGroup> {
  const groups = new Map<string, Array<DocPage>>()
  for (const p of pages) {
    const segments = p.slug.replace(/^\/|\/$/g, '').split('/')
    if (segments[0] === '') continue
    const key = segments.length > 1 ? (segments[0] ?? '') : ''
    const list = groups.get(key) ?? []
    list.push(p)
    groups.set(key, list)
  }
  return [...groups.entries()]
    .map(([key, list]) => ({
      key,
      label: key ? groupLabel(key) : '',
      pages: [...list].sort(
        (a, b) =>
          a.sidebarOrder - b.sidebarOrder || a.title.localeCompare(b.title),
      ),
    }))
    .sort(
      (a, b) =>
        groupRank(a.key) - groupRank(b.key) || a.key.localeCompare(b.key),
    )
}

// --- Safe Markdown & Block HTML rendering -----------------------------------

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeHref(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed
  if (trimmed.startsWith('#')) return trimmed
  try {
    const url = new URL(trimmed)
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) {
      return trimmed
    }
  } catch {
    // unsafe or invalid URL
  }
  return '#'
}

function formatInlineMarkdown(text: string): string {
  const escaped = escapeHtml(text)
  return escaped
    .replace(
      /!\[([^\]]*)\]\(([^)]+)\)/g,
      (_m, alt: string, src: string) => {
        const safeSrc = escapeHtml(sanitizeHref(src))
        const safeAlt = escapeHtml(alt)
        if (isVideoUrl(src)) {
          const ariaLabel = alt ? ` aria-label="${safeAlt}"` : ''
          return `<video src="${safeSrc}" controls playsinline preload="metadata"${ariaLabel} class="cms-md-video max-w-full rounded-md"></video>`
        }
        if (isCmsMediaUrl(src)) {
          const attrs = mediaImgAttrs({ src, alt })
          const srcsetAttr = attrs.srcset
            ? ` srcset="${escapeHtml(attrs.srcset)}" sizes="${escapeHtml(attrs.sizes ?? '100vw')}"`
            : ''
          return `<img src="${escapeHtml(attrs.src)}"${srcsetAttr} alt="${safeAlt}" loading="lazy" decoding="async" />`
        }
        return `<img src="${safeSrc}" alt="${safeAlt}" loading="lazy" decoding="async" />`
      },
    )
    .replace(
      /\[([^\]]+)\]\(([^)]+)\)/g,
      (_m, label: string, href: string) =>
        `<a href="${escapeHtml(sanitizeHref(href))}">${label}</a>`,
    )
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
}

/**
 * Lightweight, safe GFM-subset markdown-to-HTML renderer for view layers that
 * render HTML directly (Svelte `{@html}`, Vue `v-html`, Web Components).
 */
export function renderMarkdownToHtml(markdown: string): string {
  if (!markdown.trim()) return ''
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const out: Array<string> = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i] ?? ''

    // Fenced code block
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim()
      i++
      const codeLines: Array<string> = []
      while (i < lines.length && !(lines[i] ?? '').startsWith('```')) {
        codeLines.push(lines[i] ?? '')
        i++
      }
      if (i < lines.length) i++
      const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : ''
      out.push(
        `<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`,
      )
      continue
    }

    if (!line.trim()) {
      i++
      continue
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line)
    if (headingMatch) {
      const level = (headingMatch[1] ?? '#').length
      out.push(
        `<h${level}>${formatInlineMarkdown(headingMatch[2] ?? '')}</h${level}>`,
      )
      i++
      continue
    }

    // Blockquote
    if (line.startsWith('>')) {
      const quoteLines: Array<string> = []
      while (i < lines.length && (lines[i] ?? '').startsWith('>')) {
        quoteLines.push((lines[i] ?? '').replace(/^>\s?/, ''))
        i++
      }
      out.push(
        `<blockquote><p>${formatInlineMarkdown(quoteLines.join(' '))}</p></blockquote>`,
      )
      continue
    }

    // Unordered list
    if (/^[-*]\s+/.test(line)) {
      const items: Array<string> = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i] ?? '')) {
        items.push(
          `<li>${formatInlineMarkdown((lines[i] ?? '').replace(/^[-*]\s+/, ''))}</li>`,
        )
        i++
      }
      out.push(`<ul>${items.join('')}</ul>`)
      continue
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items: Array<string> = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i] ?? '')) {
        items.push(
          `<li>${formatInlineMarkdown((lines[i] ?? '').replace(/^\d+\.\s+/, ''))}</li>`,
        )
        i++
      }
      out.push(`<ol>${items.join('')}</ol>`)
      continue
    }

    // Paragraph
    const para: Array<string> = []
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !(lines[i] ?? '').startsWith('#') &&
      !(lines[i] ?? '').startsWith('```') &&
      !(lines[i] ?? '').startsWith('>') &&
      !/^[-*]\s+/.test(lines[i] ?? '') &&
      !/^\d+\.\s+/.test(lines[i] ?? '')
    ) {
      para.push((lines[i] ?? '').trim())
      i++
    }
    out.push(`<p>${formatInlineMarkdown(para.join(' '))}</p>`)
  }

  return out.join('\n')
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function renderGenericFieldHtml(
  field: Field,
  value: unknown,
  blockIndex?: number,
): string {
  const dataAttrs =
    blockIndex !== undefined
      ? ` data-cms-block-index="${blockIndex}" data-cms-field="${escapeHtml(field.name)}"`
      : ` data-cms-field="${escapeHtml(field.name)}"`

  switch (field.type) {
    case 'image': {
      const src = str(value)
      if (!src) return ''
      const attrs = mediaImgAttrs({ src, alt: field.label })
      return `<img src="${escapeHtml(attrs.src)}"${attrs.srcset ? ` srcset="${escapeHtml(attrs.srcset)}" sizes="${escapeHtml(attrs.sizes ?? '100vw')}"` : ''} alt="${escapeHtml(attrs.alt)}" class="max-h-96 w-full object-cover" style="border-radius: var(--cms-radius)"${dataAttrs} />`
    }
    case 'markdown':
    case 'richtext': {
      const md = str(value)
      if (!md) return ''
      return `<div class="prose-cms leading-relaxed"${dataAttrs}>${renderMarkdownToHtml(md)}</div>`
    }
    case 'textarea': {
      const text = str(value)
      if (!text) return ''
      return `<p class="whitespace-pre-wrap leading-relaxed"${dataAttrs}>${escapeHtml(text)}</p>`
    }
    case 'url': {
      const href = str(value)
      if (!href) return ''
      return `<p${dataAttrs}><a href="${escapeHtml(sanitizeHref(href))}" class="underline" style="color: var(--cms-accent)">${escapeHtml(href)}</a></p>`
    }
    case 'text':
    case 'slug':
    case 'number':
    case 'boolean':
    case 'date':
    case 'datetime':
    case 'email':
    case 'color':
    case 'select':
    case 'multiselect':
    case 'relation':
    case 'asset':
    case 'array':
    case 'blocks':
    case 'group':
    case 'json':
    default: {
      if (value === undefined || value === null || value === '') return ''
      const display = Array.isArray(value)
        ? value.map(String).join(', ')
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value)
      return `<div class="text-sm"${dataAttrs}><span class="font-medium" style="color: var(--cms-muted)">${escapeHtml(field.label)}: </span><span>${escapeHtml(display)}</span></div>`
    }
  }
}

export interface BlockRenderOptions {
  blockIndex?: number
  interactive?: boolean
}

/**
 * Render a single CMS `Block` to HTML using the theme CSS variables and
 * `data-cms-block-index` / `data-cms-field` attributes for interactive selection.
 */
export function renderBlockToHtml(
  block: Block,
  options: BlockRenderOptions = {},
): string {
  const effectiveIndex =
    options.blockIndex !== undefined
      ? options.blockIndex
      : options.interactive
        ? 0
        : undefined
  const idxAttr =
    effectiveIndex !== undefined
      ? ` data-cms-block-index="${effectiveIndex}"`
      : ''
  const fieldAttr = (name: string) =>
    `${idxAttr} data-cms-field="${escapeHtml(name)}"`

  let bt: BlockType | undefined
  try {
    bt = blockTypeMap()[block._type]
  } catch {
    bt = undefined
  }

  switch (block._type) {
    case 'hero': {
      const image = str(block.image)
      const heading = escapeHtml(str(block.heading || block.headline))
      const headingField =
        block.headline !== undefined && block.heading === undefined
          ? 'headline'
          : 'heading'
      const subheading = str(block.subheading || block.subheadline)
      const subheadingField =
        block.subheadline !== undefined && block.subheading === undefined
          ? 'subheadline'
          : 'subheading'
      const imgHtml = image
        ? `<img src="${escapeHtml(image)}" alt="" class="absolute inset-0 h-full w-full object-cover opacity-50" />`
        : ''
      const subHtml = subheading
        ? `<p class="mt-2 text-lg opacity-85"${fieldAttr(subheadingField)}>${escapeHtml(subheading)}</p>`
        : ''
      return `<section class="relative overflow-hidden" style="background: var(--cms-heading); color: var(--cms-bg); border-radius: var(--cms-radius)"${fieldAttr('image')}>${imgHtml}<div class="relative px-8 py-16"><h2 class="text-3xl font-bold"${fieldAttr(headingField)}>${heading}</h2>${subHtml}</div></section>`
    }
    case 'richText': {
      const md = str(block.markdown || block.body)
      const mdField =
        block.body !== undefined && block.markdown === undefined
          ? 'body'
          : 'markdown'
      return `<div class="prose-cms leading-relaxed"${fieldAttr(mdField)}>${renderMarkdownToHtml(md)}</div>`
    }
    case 'image': {
      const src = str(block.src || block.image)
      const srcField =
        block.image !== undefined && block.src === undefined ? 'image' : 'src'
      const alt = str(block.alt)
      const caption = str(block.caption)
      const imgHtml = src
        ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="max-h-96 w-full object-cover" style="border-radius: var(--cms-radius)" />`
        : `<div class="flex h-48 items-center justify-center text-sm" style="background: var(--cms-surface); color: var(--cms-muted); border-radius: var(--cms-radius)">(no image)</div>`
      const capHtml = caption
        ? `<figcaption class="text-center text-sm" style="color: var(--cms-muted)"${fieldAttr('caption')}>${escapeHtml(caption)}</figcaption>`
        : ''
      return `<figure class="space-y-2"${fieldAttr(srcField)}>${imgHtml}${capHtml}</figure>`
    }
    case 'quote': {
      const quote = str(block.quote || block.body)
      const quoteField =
        block.body !== undefined && block.quote === undefined ? 'body' : 'quote'
      const attribution = str(block.attribution || block.author)
      const attributionField =
        block.author !== undefined && block.attribution === undefined
          ? 'author'
          : 'attribution'
      const attrHtml = attribution
        ? `<cite class="mt-2 block text-xs not-italic" style="color: var(--cms-muted)"${fieldAttr(attributionField)}>— ${escapeHtml(attribution)}</cite>`
        : ''
      return `<blockquote class="border-l-4 pl-4 italic" style="border-color: var(--cms-accent)"${fieldAttr(quoteField)}><p>${escapeHtml(quote)}</p>${attrHtml}</blockquote>`
    }
    case 'cta': {
      const label = escapeHtml(str(block.label) || 'Button')
      const href = escapeHtml(sanitizeHref(str(block.href) || '#'))
      const variant = str(block.variant)
      const style =
        variant === 'secondary'
          ? 'background: var(--cms-surface); color: var(--cms-fg); border: 1px solid var(--cms-border); border-radius: var(--cms-radius)'
          : 'background: var(--cms-accent); color: var(--cms-accent-fg); border-radius: var(--cms-radius)'
      return `<div><a href="${href}" style="${style}" class="inline-block px-5 py-2.5 text-sm font-medium transition hover:opacity-90"${fieldAttr('label')}>${label}</a></div>`
    }
    case 'callout': {
      const tone = str(block.tone) || 'info'
      const title = str(block.title)
      const body = str(block.body)
      const titleHtml = title
        ? `<div class="mb-1 text-sm font-semibold"${fieldAttr('title')}>${escapeHtml(title)}</div>`
        : ''
      return `<aside data-cms-callout="${escapeHtml(tone)}" class="border-l-4 px-5 py-4" style="border-radius: var(--cms-radius)"><div class="text-xs font-semibold uppercase tracking-wider opacity-70" style="margin-bottom: 0.25rem">${escapeHtml(tone)}</div>${titleHtml}<div class="prose-cms text-sm leading-relaxed"${fieldAttr('body')}>${renderMarkdownToHtml(body)}</div></aside>`
    }
    case 'code': {
      const filename = str(block.filename)
      const language = str(block.language)
      const code = escapeHtml(str(block.code))
      const headerHtml =
        filename || language
          ? `<div class="flex items-center justify-between border-b border-white/10 px-4 py-2 font-mono text-xs text-neutral-400"><span${fieldAttr('filename')}>${escapeHtml(filename)}</span><span class="uppercase">${escapeHtml(language)}</span></div>`
          : ''
      return `<div class="overflow-hidden border" style="background: #0f172a; color: #e2e8f0; border-color: var(--cms-border); border-radius: var(--cms-radius)">${headerHtml}<pre class="overflow-x-auto p-4 font-mono text-xs leading-relaxed"${fieldAttr('code')}><code>${code}</code></pre></div>`
    }
    case 'columns': {
      const left = renderMarkdownToHtml(str(block.left))
      const right = renderMarkdownToHtml(str(block.right))
      return `<div class="grid gap-6 sm:grid-cols-2"><div class="prose-cms border p-5 leading-relaxed" style="background: var(--cms-surface); border-color: var(--cms-border); border-radius: var(--cms-radius)"${fieldAttr('left')}>${left}</div><div class="prose-cms border p-5 leading-relaxed" style="background: var(--cms-surface); border-color: var(--cms-border); border-radius: var(--cms-radius)"${fieldAttr('right')}>${right}</div></div>`
    }
    case 'embed': {
      const url = str(block.url)
      const title = str(block.title) || 'Embedded content'
      const caption = str(block.caption)
      const inner = url
        ? `<div class="aspect-video w-full overflow-hidden border" style="border-color: var(--cms-border); border-radius: var(--cms-radius)"${fieldAttr('url')}><iframe src="${escapeHtml(sanitizeHref(url))}" title="${escapeHtml(title)}" class="h-full w-full" loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation"></iframe></div>`
        : `<div class="flex h-48 items-center justify-center border text-sm" style="background: var(--cms-surface); border-color: var(--cms-border); color: var(--cms-muted); border-radius: var(--cms-radius)"${fieldAttr('url')}>(no embed URL)</div>`
      const cap = caption
        ? `<figcaption class="text-center text-sm" style="color: var(--cms-muted)"${fieldAttr('caption')}>${escapeHtml(caption)}</figcaption>`
        : ''
      return `<figure class="space-y-2">${inner}${cap}</figure>`
    }
    default: {
      if (bt && bt.fields.length > 0) {
        const fieldsHtml = bt.fields
          .map((f) => renderGenericFieldHtml(f, block[f.name], effectiveIndex))
          .filter(Boolean)
          .join('')
        return `<section class="space-y-3 border p-6" style="background: var(--cms-surface); border-color: var(--cms-border); border-radius: var(--cms-radius)">${fieldsHtml}</section>`
      }
      return `<pre class="rounded bg-neutral-100 p-4 text-xs">${escapeHtml(JSON.stringify(block, null, 2))}</pre>`
    }
  }
}

/**
 * Render an ordered list of CMS blocks to HTML.
 */
export function renderBlocksToHtml(
  blocks: ReadonlyArray<Block>,
  options: { className?: string; interactive?: boolean } = {},
): string {
  if (!Array.isArray(blocks) || blocks.length === 0) return ''
  const cls = escapeHtml(options.className ?? 'space-y-8')
  const inner = blocks
    .map((b, i) =>
      renderBlockToHtml(b, {
        blockIndex: i,
        interactive: options.interactive,
      }),
    )
    .join('\n')
  return `<div class="${cls}">${inner}</div>`
}

// --- Framework-agnostic reactive Auth Store ---------------------------------

export interface CmsAuthStore {
  /** Standard Svelte-compatible store subscription. Calls `run` immediately and on change. */
  subscribe: (run: (session: CmsSession) => void) => () => void
  /** Read the current normalized session synchronously. */
  getSession: () => CmsSession
  /** Update the current session and notify subscribers. */
  setSession: (next: CmsSession | CmsSessionInput) => void
  /** Check a global permission or collection-scoped action against the current session. */
  can: (what: Permission | CollectionAction, collection?: string) => boolean
  /** Read the active AI capability flags. */
  getAi: () => CmsAiCapabilities
  /** Underlying `@tanstack/store` for selector-based consumers. */
  readonly store: Store<CmsSession>
}

export function canWithSession(
  session: CmsSession,
  what: Permission | CollectionAction,
  collection?: string,
): boolean {
  if (collection !== undefined || !what.includes('.')) {
    let config
    try {
      config = getCmsConfig()
    } catch {
      return false
    }
    return canAccessCollection(
      session,
      collection ? config.collections[collection] : undefined,
      what as CollectionAction,
    )
  }
  return hasPermission(session, what as Permission)
}

/**
 * Create a framework-agnostic reactive auth store. Implements the `{ subscribe }`
 * store contract so Svelte 5 (`$auth`) and other reactive frameworks can
 * subscribe directly.
 */
export function createCmsAuthStore(
  initialSession: CmsSession | CmsSessionInput = DEFAULT_UNCONFIGURED_SESSION,
): CmsAuthStore {
  const store = new Store<CmsSession>(normalizeSession(initialSession))

  return {
    subscribe(run) {
      run(store.state)
      const sub = store.subscribe(() => run(store.state))
      return () => sub.unsubscribe()
    },
    getSession() {
      return store.state
    },
    setSession(next) {
      store.setState(() => ({
        ...normalizeSession(next),
        ai: next.ai ?? store.state.ai,
      }))
    },
    can(what, collection) {
      return canWithSession(store.state, what, collection)
    },
    getAi() {
      return store.state.ai ?? { text: false, image: false }
    },
    store,
  }
}
