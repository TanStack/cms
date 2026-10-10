/**
 * Conservative SVG sanitizer for uploads. Removes everything that can run
 * script or pull in external resources; served SVGs additionally carry a
 * locked-down CSP (see `mediaResponseHeaders`), so this is defense in depth.
 */

const DANGEROUS_ELEMENTS = [
  'script',
  'foreignObject',
  'iframe',
  'embed',
  'object',
  'audio',
  'video',
  'handler',
  'listener',
  'set',
  'animate',
  'animateMotion',
  'animateTransform',
]

export function sanitizeSvg(input: string): string {
  let svg = input
  // DTDs / entities (XXE, billion laughs)
  svg = svg.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, '')
  svg = svg.replace(/<!ENTITY[\s\S]*?>/gi, '')
  // processing instructions other than the xml declaration
  svg = svg.replace(/<\?(?!xml\s)[\s\S]*?\?>/gi, '')
  for (const el of DANGEROUS_ELEMENTS) {
    const paired = new RegExp(`<${el}\\b[\\s\\S]*?<\\/${el}\\s*>`, 'gi')
    const single = new RegExp(`<${el}\\b[^>]*\\/?>`, 'gi')
    svg = svg.replace(paired, '').replace(single, '')
  }
  // event handler attributes (onload=, onclick=, …). The attribute may be
  // separated from the previous token by whitespace, `/`, or a closing quote,
  // all of which browsers accept — so anchor on a non-identifier boundary
  // rather than requiring whitespace (`<svg/onload=…>` must not slip through).
  svg = svg.replace(
    /(?<![\w-])on[a-z0-9_-]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
    '',
  )
  // href / xlink:href / src to anything but fragments or inline raster images
  svg = svg.replace(
    /(?<![\w-])((?:xlink:)?href|src)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match, _attr, _q, dq?: string, sq?: string, bare?: string) => {
      const value = (dq ?? sq ?? bare ?? '').trim()
      if (value.startsWith('#')) return match
      if (/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(value)) return match
      return ''
    },
  )
  // CSS escapes: imports, external url(), legacy expression()/behaviors
  svg = svg.replace(/@import[^;]*;?/gi, '')
  svg = svg.replace(/url\(\s*(['"]?)(?!#)[^)]*\1\s*\)/gi, 'none')
  svg = svg.replace(/expression\s*\(/gi, '(')
  svg = svg.replace(/javascript:/gi, '')
  return svg
}
