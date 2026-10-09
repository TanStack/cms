/**
 * Responsive CMS media helpers & Svelte `use:mediaImg` action (`@tanstack/cms-ui-svelte`).
 */
import {
  escapeHtml,
  isCmsMediaUrl,
  mediaImgAttrs,
  mediaSrcSet,
  withMediaParams,
} from '@tanstack/cms-core'
import type { MediaImgAttributes, MediaImgOptions } from '@tanstack/cms-core'

export { isCmsMediaUrl, mediaImgAttrs, mediaSrcSet, withMediaParams }
export type { MediaImgAttributes, MediaImgOptions }

function applyImgAttrs(node: HTMLImageElement, options: MediaImgOptions): void {
  const attrs = mediaImgAttrs(options)
  node.src = attrs.src
  node.alt = attrs.alt
  node.loading = attrs.loading
  node.decoding = attrs.decoding
  if (attrs.srcset) {
    node.setAttribute('srcset', attrs.srcset)
  } else {
    node.removeAttribute('srcset')
  }
  if (attrs.sizes) {
    node.setAttribute('sizes', attrs.sizes)
  } else {
    node.removeAttribute('sizes')
  }
  if (attrs.class) {
    node.className = attrs.class
  }
  if (attrs.fetchpriority) {
    node.setAttribute('fetchpriority', attrs.fetchpriority)
  } else {
    node.removeAttribute('fetchpriority')
  }
}

/**
 * Svelte action (`<img use:mediaImg={{ src, alt, width }} />`) that reactive-updates
 * responsive `srcset`, `sizes`, `loading`, and `decoding` attributes for CMS media.
 */
export function mediaImg(
  node: HTMLImageElement,
  initialOptions: MediaImgOptions,
): {
  update: (nextOptions: MediaImgOptions) => void
  destroy: () => void
} {
  applyImgAttrs(node, initialOptions)
  return {
    update(nextOptions) {
      applyImgAttrs(node, nextOptions)
    },
    destroy() {},
  }
}

/**
 * Render a CMS `<img ... />` HTML string (for `{@html MediaImg({ src, alt })}` in SSR/Svelte).
 */
export function MediaImg(options: MediaImgOptions): string {
  const attrs = mediaImgAttrs(options)
  const parts = [
    `src="${escapeHtml(attrs.src)}"`,
    ...(attrs.srcset ? [`srcset="${escapeHtml(attrs.srcset)}"`] : []),
    ...(attrs.sizes ? [`sizes="${escapeHtml(attrs.sizes)}"`] : []),
    `alt="${escapeHtml(attrs.alt)}"`,
    ...(attrs.class ? [`class="${escapeHtml(attrs.class)}"`] : []),
    `loading="${attrs.loading}"`,
    `decoding="${attrs.decoding}"`,
    ...(attrs.fetchpriority ? [`fetchpriority="${attrs.fetchpriority}"`] : []),
  ]
  return `<img ${parts.join(' ')} />`
}
