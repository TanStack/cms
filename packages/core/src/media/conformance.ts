/**
 * The `MediaAdapter` conformance suite. Every media backend runs it:
 *
 * ```ts
 * import { describe, expect, it } from 'vitest'
 * import { runMediaConformance } from '@tanstack/cms-core/media/conformance'
 * runMediaConformance('s3', () => s3Media({ … }), { describe, it, expect })
 * ```
 */
import type { ConformanceRunner } from '../storage/conformance'
import type { MediaAdapter } from './types'

export function runMediaConformance(
  name: string,
  create: () => MediaAdapter | Promise<MediaAdapter>,
  { describe, it, expect }: ConformanceRunner,
): void {
  describe(`MediaAdapter conformance: ${name}`, () => {
    it('declares the media-contract version', async () => {
      const m = await create()
      expect(m.version).toBe(1)
    })

    it('round-trips bytes', async () => {
      const m = await create()
      const bytes = new Uint8Array([1, 2, 3, 250])
      await m.put('a1.png', bytes, { contentType: 'image/png' })
      const got = await m.get('a1.png')
      expect(got).not.toBeNull()
      expect(Array.from(got?.bytes ?? [])).toEqual([1, 2, 3, 250])
    })

    it('returns null for missing keys', async () => {
      const m = await create()
      expect(await m.get('missing.png')).toBeNull()
    })

    it('overwrites and deletes', async () => {
      const m = await create()
      await m.put('b1.png', new Uint8Array([1]), { contentType: 'image/png' })
      await m.put('b1.png', new Uint8Array([2, 2]), {
        contentType: 'image/png',
      })
      expect(Array.from((await m.get('b1.png'))?.bytes ?? [])).toEqual([2, 2])
      await m.delete('b1.png')
      expect(await m.get('b1.png')).toBeNull()
      // deleting a missing key is a no-op
      await m.delete('b1.png')
    })

    it('lists stored objects when supported', async () => {
      const m = await create()
      if (!m.list) return
      await m.put('c1.png', new Uint8Array([1, 2]), {
        contentType: 'image/png',
      })
      await m.put('c2.jpg', new Uint8Array([1]), { contentType: 'image/jpeg' })
      const seen = new Map<string, number>()
      for await (const entry of m.list()) seen.set(entry.key, entry.size)
      expect(seen.get('c1.png')).toBe(2)
      expect(seen.get('c2.jpg')).toBe(1)
    })
  })
}
