/**
 * A collection's `publicPrefix`, normalized. Dependency-free, so the light
 * definition entry (`./definition.ts`) can load it in plain Node.
 */

const PREFIX_SEGMENT_RE = /^[a-z0-9][a-z0-9._~-]*$/i

/**
 * A `publicPrefix` as routes mount it: `''` for the site root, otherwise
 * `/segment(s)` without a trailing slash. Throws on a segment a route path
 * can't hold literally (`$id`, `{-$x}`, spaces).
 */
export function normalizePublicPrefix(raw: string): string {
  const segments = raw
    .trim()
    .split('/')
    .filter((s) => s !== '')
  for (const segment of segments) {
    if (!PREFIX_SEGMENT_RE.test(segment)) {
      throw new Error(
        `publicPrefix "${raw}": "${segment}" is not a plain path segment.`,
      )
    }
  }
  return segments.length ? `/${segments.join('/')}` : ''
}
