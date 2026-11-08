/**
 * Resolve and rewrite the relative Markdown links inside a docs body so they
 * navigate within the preview. A source file links to its neighbours as
 * `./data-mutations.md` or `../api/router/RouterType.md`; in the preview those
 * must become `/docs/<slug>`. Pure string work — safe on the client.
 */

const PREFIX = '/docs'

/** Resolve a relative link target against a page's slug into a doc slug. */
export function resolveDocSlug(fromSlug: string, target: string): string {
  const fromDir =
    fromSlug === '/' ? [] : fromSlug.split('/').slice(0, -1)
  const clean = target.replace(/\.mdx?$/i, '').replace(/\/index$/i, '')
  const stack = [...fromDir]
  for (const part of clean.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') stack.pop()
    else stack.push(part)
  }
  const slug = stack.join('/')
  return slug === '' || slug === 'index' ? '/' : slug
}

/** The preview URL for a slug. */
export function docHref(slug: string): string {
  return slug === '/' ? PREFIX : `${PREFIX}/${slug}`
}

const EXTERNAL = /^(https?:|mailto:|tel:|data:|\/|#)/i

/**
 * Rewrite relative doc links in a Markdown body to `/docs/<slug>`, leaving
 * external links, in-page anchors, images, and fenced code untouched.
 */
export function rewriteLinks(markdown: string, fromSlug: string): string {
  const lines = markdown.split('\n')
  let inFence = false
  const linkRe = /(!?)(\[[^\]]*\])\(([^)\s]+)(\s+"[^"]*")?\)/g
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence
        return line
      }
      if (inFence) return line
      return line.replace(linkRe, (whole, bang, text, target, title = '') => {
        if (bang) return whole // image — leave the asset reference as-is
        if (EXTERNAL.test(target)) return whole
        const [pathPart, anchor] = target.split('#')
        if (!pathPart) return whole // pure anchor
        const slug = resolveDocSlug(fromSlug, pathPart)
        const href = docHref(slug) + (anchor ? `#${anchor}` : '')
        return `${text}(${href}${title})`
      })
    })
    .join('\n')
}
