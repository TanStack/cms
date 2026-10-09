/**
 * Theme resolution — the one place that knows the CMS's semantic design tokens
 * and how an app's `theme` config maps onto them. The public shell and block
 * renderer style themselves entirely from these CSS custom properties, so a
 * migrated app can look like its source CMS by overriding a few tokens in
 * `defineCms({ theme: { tokens } })` — no fork of the core routes.
 *
 * Client-safe (no server imports): both the browser bundle and SSR read it.
 */
import { getCmsConfig } from '../config'
import type { CmsTheme, CmsVariant } from '../config'

/**
 * Every themeable token and its default value (the generic TanStack CMS look).
 * Keys are CSS custom-property names minus the `--cms-` prefix; an app's
 * `theme.tokens` is merged over this set. Keep this list and `@tanstack/cms-ui-react/styles.css`'s
 * fallbacks in sync.
 */
export const DEFAULT_TOKENS: Record<string, string> = {
  // surfaces & text
  bg: '#fafafa',
  surface: '#ffffff',
  fg: '#171717',
  muted: '#737373',
  border: '#e5e5e5',
  heading: '#0a0a0a',
  // accent (links, buttons, active states)
  accent: '#4f46e5',
  'accent-fg': '#ffffff',
  'accent-soft': '#eef2ff',
  // chrome
  'header-bg': '#ffffff',
  'sidebar-bg': '#ffffff',
  // typography
  'font-body':
    'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  'font-heading': 'var(--cms-font-body)',
  'font-mono':
    'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  // shape & measure
  radius: '0.75rem',
  'content-width': '44rem',
  'page-width': '64rem',
}

export interface ResolvedTheme {
  name: string
  tagline: string
  variant: CmsVariant
  footer: string
  tokens: Record<string, string>
  fontLinks: Array<string>
}

/** Read the app's theme, merged over defaults. Safe to call in a component. */
export function getTheme(): ResolvedTheme {
  const t: CmsTheme = getCmsConfig().theme ?? {}
  return {
    name: t.name ?? 'TanStack CMS',
    tagline: t.tagline ?? '',
    variant: t.variant ?? 'default',
    footer: t.footer ?? '',
    tokens: { ...DEFAULT_TOKENS, ...(t.tokens ?? {}) },
    fontLinks: t.fontLinks ?? [],
  }
}

/** The resolved tokens as a `:root { --cms-*: … }` rule, for a <style> tag. */
export function themeCss(theme?: ResolvedTheme | CmsTheme): string {
  const base = getTheme()
  const tokens =
    theme && 'tokens' in theme && theme.tokens
      ? { ...DEFAULT_TOKENS, ...base.tokens, ...theme.tokens }
      : base.tokens
  const decls = Object.entries(tokens)
    .map(([k, v]) => `--cms-${k}:${v};`)
    .join('')
  return `:root{${decls}}`
}
