/**
 * Grapheme-aware measuring and splitting.
 *
 * Bluesky caps `app.bsky.feed.post.text` at 300 *graphemes* (user-perceived
 * characters), not code points or bytes — so an emoji or a combining sequence
 * counts as one. We measure with `Intl.Segmenter` and always cut on grapheme
 * boundaries so we never split a multi-code-point cluster.
 */

export const POST_GRAPHEME_LIMIT = 300

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Split a string into an array of grapheme clusters. */
export function toGraphemes(text: string): Array<string> {
  const out: Array<string> = []
  for (const { segment } of segmenter.segment(text)) out.push(segment)
  return out
}

/** The number of grapheme clusters in `text`. */
export function graphemeLength(text: string): number {
  let n = 0
  for (const _ of segmenter.segment(text)) n++
  return n
}

/**
 * Truncate to at most `max` graphemes, appending `ellipsis` (which itself
 * counts toward the budget). Trims a dangling partial word and trailing
 * whitespace before adding the ellipsis. Returns the input unchanged when it
 * already fits.
 */
export function truncateGraphemes(
  text: string,
  max: number,
  ellipsis = '…',
): string {
  if (graphemeLength(text) <= max) return text
  const ellipsisLen = graphemeLength(ellipsis)
  const budget = Math.max(0, max - ellipsisLen)
  const graphemes = toGraphemes(text)
  let kept = graphemes.slice(0, budget).join('')
  // Avoid cutting mid-word when there's a nearby space to break on.
  const lastSpace = kept.lastIndexOf(' ')
  if (lastSpace > budget * 0.6) kept = kept.slice(0, lastSpace)
  kept = kept.replace(/\s+$/u, '')
  return kept + ellipsis
}

/**
 * Split `text` into a sequence of posts that each fit within `max` graphemes,
 * reserving room for a `" (i/n)"` counter suffix. Breaks on paragraph, then
 * sentence, then word boundaries; a single oversized word is hard-cut.
 */
export function splitIntoThread(
  text: string,
  max: number = POST_GRAPHEME_LIMIT,
): Array<string> {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (graphemeLength(trimmed) <= max) return [trimmed]

  // Reserve space for the longest likely counter suffix (e.g. " (12/12)").
  const counterReserve = 8
  const budget = Math.max(16, max - counterReserve)

  const chunks: Array<string> = []
  let remaining = trimmed
  while (graphemeLength(remaining) > budget) {
    const window = toGraphemes(remaining).slice(0, budget).join('')
    let cut =
      lastBoundary(window, /\n\n/g) ??
      lastBoundary(window, /[.!?]\s/g) ??
      window.lastIndexOf(' ')
    if (cut <= 0) cut = window.length // oversized token: hard cut
    chunks.push(remaining.slice(0, cut).trim())
    remaining = remaining.slice(cut).trim()
  }
  if (remaining) chunks.push(remaining)

  const total = chunks.length
  if (total === 1) return chunks
  return chunks.map((c, i) => `${c} (${i + 1}/${total})`)
}

/** Index just past the last match of `re` in `s`, or null when none. */
function lastBoundary(s: string, re: RegExp): number | null {
  let idx: number | null = null
  let m: RegExpExecArray | null
  re.lastIndex = 0
  while ((m = re.exec(s)) !== null) {
    idx = m.index + m[0].length
    if (m.index === re.lastIndex) re.lastIndex++
  }
  return idx
}
