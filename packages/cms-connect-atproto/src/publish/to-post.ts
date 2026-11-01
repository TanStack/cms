/**
 * Pure mapping from a CMS document to a Bluesky post *plan*.
 *
 * This does no I/O: it decides the post text(s), the canonical link, and which
 * media/card to embed. `publisher.ts` turns the plan into records — uploading
 * blobs, resolving mentions, and writing to the PDS.
 *
 * Embed rule (native-post, teaser + link):
 *  - With an image → `images` embed, and the link is appended to the text (as a
 *    link facet) since a post can carry only one embed.
 *  - Without an image → `external` link-card embed carrying the canonical URL;
 *    the text stays a clean teaser.
 */
import {
  DEFAULT_IMAGE_FIELDS,
  DEFAULT_SLUG_FIELD,
  DEFAULT_TEXT_FIELDS,
} from '../config'
import {
  POST_GRAPHEME_LIMIT,
  graphemeLength,
  splitIntoThread,
  truncateGraphemes,
} from './graphemes'
import type { AtpPublishMapping } from '../types'
import type { Doc, JsonValue } from '@tanstack/cms-core'

export interface PostPlan {
  /** One rendered text per post in the thread (length ≥ 1). */
  texts: Array<string>
  /** Canonical link back to the CMS-hosted content, when resolvable. */
  link?: string
  /** Image embed source (a CMS media URL) + alt text. */
  image?: { url: string; alt: string }
  /** External link-card metadata (used when there's no image). */
  external?: { uri: string; title: string; description: string }
}

/** Strip common Markdown syntax down to readable plain text. */
export function markdownToPlain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/(\*\*|__|~~|\*|_)/g, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function asString(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/** A media field may be a URL string or an object holding `url`/`src`/`alt`. */
function mediaFrom(
  value: JsonValue | undefined,
): { url: string; alt: string } | null {
  if (typeof value === 'string' && value) return { url: value, alt: '' }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, JsonValue>
    const url = asString(obj.url) || asString(obj.src)
    if (url) return { url, alt: asString(obj.alt) || asString(obj.caption) }
  }
  return null
}

function resolveText(doc: Doc, mapping: AtpPublishMapping): string {
  if (mapping.textField) return asString(doc[mapping.textField])
  for (const field of DEFAULT_TEXT_FIELDS) {
    const v = asString(doc[field])
    if (v.trim()) return v
  }
  return ''
}

function resolveLink(doc: Doc, mapping: AtpPublishMapping): string | undefined {
  if (mapping.linkField) {
    const v = asString(doc[mapping.linkField])
    if (v) return v
  }
  if (mapping.linkBase) {
    const slug = asString(doc[mapping.slugField ?? DEFAULT_SLUG_FIELD])
    if (slug) return joinUrl(mapping.linkBase, slug)
  }
  return undefined
}

function resolveImage(
  doc: Doc,
  mapping: AtpPublishMapping,
): { url: string; alt: string } | null {
  if (mapping.imageField) return mediaFrom(doc[mapping.imageField])
  for (const field of DEFAULT_IMAGE_FIELDS) {
    const hit = mediaFrom(doc[field])
    if (hit) return hit
  }
  return null
}

function joinUrl(base: string, slug: string): string {
  return `${base.replace(/\/+$/, '')}/${slug.replace(/^\/+/, '')}`
}

/** Build the post plan for a document under a publish mapping. */
export function docToPostPlan(doc: Doc, mapping: AtpPublishMapping): PostPlan {
  const teaser = markdownToPlain(resolveText(doc, mapping))
  const link = resolveLink(doc, mapping)
  const image = resolveImage(doc, mapping)
  const title = asString(doc.title)

  if (image) {
    // Image embed: the link (if any) rides along in the text as a facet.
    const texts = fitTexts(teaser, { thread: mapping.thread, appendLink: link })
    return { texts, ...(link ? { link } : {}), image }
  }

  if (link) {
    // No image: the link becomes an external card; text stays a clean teaser.
    const texts = fitTexts(teaser, { thread: mapping.thread })
    return {
      texts,
      link,
      external: {
        uri: link,
        title: title || teaser.slice(0, 80),
        description: truncateGraphemes(teaser, 200, ''),
      },
    }
  }

  return { texts: fitTexts(teaser, { thread: mapping.thread }) }
}

/**
 * Fit teaser text into one or more posts. When `appendLink` is set, the link
 * is appended to the final post (or placed on its own trailing post if it
 * won't fit).
 */
function fitTexts(
  teaser: string,
  opts: { thread?: boolean; appendLink?: string },
): Array<string> {
  const limit = POST_GRAPHEME_LIMIT
  const linkSuffix = opts.appendLink ? `\n\n${opts.appendLink}` : ''
  const linkLen = graphemeLength(linkSuffix)

  const base = teaser.trim()
  if (!base && opts.appendLink) return [opts.appendLink]
  if (!base) return ['']

  if (opts.thread) {
    const chunks = splitIntoThread(base, limit)
    if (opts.appendLink) {
      const last = chunks[chunks.length - 1] ?? ''
      if (graphemeLength(last) + linkLen <= limit) {
        chunks[chunks.length - 1] = last + linkSuffix
      } else {
        chunks.push(opts.appendLink)
      }
    }
    return chunks
  }

  const fitted = truncateGraphemes(base, limit - linkLen)
  return [fitted + linkSuffix]
}
