import { describe, expect, it } from 'vitest'
import {
  POST_GRAPHEME_LIMIT,
  graphemeLength,
  splitIntoThread,
  toGraphemes,
  truncateGraphemes,
} from '../src/publish/graphemes'

describe('graphemes', () => {
  it('counts emoji and combining sequences as one grapheme', () => {
    expect(graphemeLength('a')).toBe(1)
    expect(graphemeLength('👩‍👩‍👧‍👦')).toBe(1) // ZWJ family
    expect(graphemeLength('é')).toBe(1) // é via combining accent
    expect(graphemeLength('🇯🇵')).toBe(1) // flag (regional indicators)
  })

  it('toGraphemes round-trips', () => {
    expect(toGraphemes('ab👍').join('')).toBe('ab👍')
    expect(toGraphemes('ab👍')).toHaveLength(3)
  })

  it('leaves text under the limit unchanged', () => {
    expect(truncateGraphemes('short', 300)).toBe('short')
  })

  it('truncates on grapheme boundaries with an ellipsis within budget', () => {
    const emoji = '👍'.repeat(20)
    const out = truncateGraphemes(emoji, 10)
    expect(graphemeLength(out)).toBeLessThanOrEqual(10)
    expect(out.endsWith('…')).toBe(true)
  })

  it('prefers to break on a word boundary', () => {
    const out = truncateGraphemes('the quick brown fox jumps over', 18)
    expect(out.endsWith('…')).toBe(true)
    // No trailing whitespace immediately before the ellipsis.
    expect(out).not.toMatch(/\s…$/)
  })

  it('returns a single chunk when short', () => {
    expect(splitIntoThread('hello world')).toEqual(['hello world'])
  })

  it('splits long text into counter-suffixed thread posts within the limit', () => {
    const para = 'Sentence number ' + 'x'.repeat(50) + '. '
    const long = para.repeat(20)
    const posts = splitIntoThread(long, POST_GRAPHEME_LIMIT)
    expect(posts.length).toBeGreaterThan(1)
    for (const p of posts) {
      expect(graphemeLength(p)).toBeLessThanOrEqual(POST_GRAPHEME_LIMIT)
    }
    expect(posts[0]).toMatch(/\(1\/\d+\)$/)
    expect(posts[posts.length - 1]).toMatch(/\(\d+\/\d+\)$/)
  })

  it('hard-cuts a single oversized token', () => {
    const posts = splitIntoThread('z'.repeat(1000), 100)
    expect(posts.length).toBeGreaterThan(1)
    for (const p of posts) expect(graphemeLength(p)).toBeLessThanOrEqual(100)
  })

  it('returns empty for blank input', () => {
    expect(splitIntoThread('   ')).toEqual([])
  })
})
