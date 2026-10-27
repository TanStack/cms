/**
 * Rich-text facet detection.
 *
 * AT Proto rich text is plain `text` plus a list of `facets`: byte-indexed
 * ranges (over the UTF-8 encoding of `text`) that carry features like links,
 * mentions, and hashtags. Offsets are **byte** offsets, so we encode once and
 * index into the byte array — a `#` at code point 5 may not be at byte 5.
 *
 * Mentions need a handle→DID lookup (a network call), so this module only
 * *locates* mention spans; `publisher.ts` resolves and attaches them.
 */
import type { AtpFacet, MentionSpan } from '../types'

const encoder = new TextEncoder()

/** UTF-8 byte length of a string. */
export function byteLength(s: string): number {
  return encoder.encode(s).length
}

/** Byte offset of the character at code-unit index `charIndex`. */
function byteOffsetAt(text: string, charIndex: number): number {
  return encoder.encode(text.slice(0, charIndex)).length
}

// A URL run: http(s)://… stopping before trailing punctuation.
const URL_RE = /https?:\/\/[^\s<>()[\]]+/g
// Hashtags: #tag (letters/digits/underscore, must start with a letter).
const TAG_RE = /(^|\s)(#[A-Za-z][A-Za-z0-9_]*)/g
// Mentions: @handle.tld (AT Proto handles are domain-like).
const MENTION_RE = /(^|\s)(@[A-Za-z0-9][A-Za-z0-9.-]+\.[A-Za-z]{2,})/g

/** Detect link and tag facets (no network). Ranges are byte offsets. */
export function detectFacets(text: string): Array<AtpFacet> {
  const facets: Array<AtpFacet> = []

  for (const m of text.matchAll(URL_RE)) {
    const raw = m[0]
    // Drop a trailing sentence period/comma that isn't part of the URL.
    const uri = raw.replace(/[.,;:!?]+$/u, '')
    const start = m.index ?? 0
    facets.push({
      index: {
        byteStart: byteOffsetAt(text, start),
        byteEnd: byteOffsetAt(text, start + uri.length),
      },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri }],
    })
  }

  for (const m of text.matchAll(TAG_RE)) {
    const lead = m[1] ?? ''
    const token = m[2] ?? ''
    const start = (m.index ?? 0) + lead.length
    facets.push({
      index: {
        byteStart: byteOffsetAt(text, start),
        byteEnd: byteOffsetAt(text, start + token.length),
      },
      features: [
        { $type: 'app.bsky.richtext.facet#tag', tag: token.slice(1) },
      ],
    })
  }

  return facets.sort((a, b) => a.index.byteStart - b.index.byteStart)
}

/** Locate `@handle` spans (byte offsets) for later DID resolution. */
export function detectMentionSpans(text: string): Array<MentionSpan> {
  const spans: Array<MentionSpan> = []
  for (const m of text.matchAll(MENTION_RE)) {
    const lead = m[1] ?? ''
    const token = m[2] ?? ''
    const start = (m.index ?? 0) + lead.length
    spans.push({
      handle: token.slice(1),
      byteStart: byteOffsetAt(text, start),
      byteEnd: byteOffsetAt(text, start + token.length),
    })
  }
  return spans
}
