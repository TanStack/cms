/**
 * Public site shell & docs layout helpers for `@tanstack/cms-ui-svelte`.
 */
import {
  adminPath,
  buildDocsSidebarTree,
  escapeHtml,
  getTheme,
} from '@tanstack/cms-core'
import type { DocPage, DocsSidebarGroup, NavItem } from '@tanstack/cms-core'
import { getCmsAuthContext } from './auth'

export { buildDocsSidebarTree }
export type { DocPage, DocsSidebarGroup, NavItem }

export interface SiteShellOptions {
  brand?: string
  nav?: ReadonlyArray<NavItem>
  active?: string
  maxWidth?: 'content' | 'page' | 'wide'
  /** Inner body HTML to wrap inside the `<main>` container. */
  bodyHtml?: string
  /** Optional HTML injected into the header slot (e.g. auth switcher). */
  headerSlotHtml?: string
  /** Whether the current user can read admin routes (defaults to active auth store check). */
  canReadAdmin?: boolean
}

const WIDTH_VAR: Record<NonNullable<SiteShellOptions['maxWidth']>, string> = {
  content: 'var(--cms-content-width)',
  page: 'var(--cms-page-width)',
  wide: '76rem',
}

/**
 * Render the public `SiteShell` HTML string for Svelte `{@html SiteShell({ ... })}`.
 */
export function SiteShell(options: SiteShellOptions = {}): string {
  let siteTitle = 'TanStack CMS'
  let tagline: string | undefined
  let adminHref = '/content'
  try {
    const theme = getTheme()
    siteTitle = theme.name
    tagline = theme.tagline
    adminHref = adminPath('/content')
  } catch {
    // fallback if config not registered yet
  }

  const brand = options.brand ?? siteTitle
  const nav = options.nav ?? [{ id: 'blog', label: 'Blog' }]
  const maxWidth = options.maxWidth ?? 'content'
  const canReadAdmin =
    options.canReadAdmin ?? getCmsAuthContext().can('content.read')

  const navLinks = nav
    .map((item) => {
      const href = item.id === 'blog' ? '/blog' : `/p/${escapeHtml(item.id)}`
      const isActive = options.active === item.id
      const style = isActive
        ? 'background: var(--cms-accent-soft); color: var(--cms-accent)'
        : 'color: var(--cms-muted)'
      return `<a href="${href}" style="${style}" class="rounded-md px-3 py-1.5 text-sm font-medium transition hover:opacity-90">${escapeHtml(item.label)}</a>`
    })
    .join('')

  const adminLink = canReadAdmin
    ? `<a href="${escapeHtml(adminHref)}" style="border-color: var(--cms-border); color: var(--cms-fg); background: var(--cms-surface)" class="ml-2 rounded-md border px-3 py-1.5 text-xs font-medium transition hover:opacity-80">Admin →</a>`
    : ''

  const taglineHtml = tagline
    ? `<span class="hidden text-xs sm:inline" style="color: var(--cms-muted)">${escapeHtml(tagline)}</span>`
    : ''

  return `<div class="min-h-screen" style="background: var(--cms-bg); color: var(--cms-fg)"><header class="border-b" style="background: var(--cms-header-bg); border-color: var(--cms-border)"><div class="mx-auto flex items-center justify-between px-6 py-4" style="max-width: ${WIDTH_VAR[maxWidth]}"><a href="/" class="flex items-baseline gap-2.5 text-lg font-bold tracking-tight" style="color: var(--cms-heading); font-family: var(--cms-font-heading)"><span>${escapeHtml(brand)}</span>${taglineHtml}</a><nav class="flex items-center gap-1">${navLinks}${options.headerSlotHtml ?? ''}${adminLink}</nav></div></header><main class="mx-auto px-6 py-10" style="max-width: ${WIDTH_VAR[maxWidth]}">${options.bodyHtml ?? ''}</main></div>`
}

export interface DocsLayoutOptions {
  pages: ReadonlyArray<DocPage>
  activeSlug: string
  bodyHtml?: string
  headerSlotHtml?: string
  canReadAdmin?: boolean
}

/**
 * Render the documentation layout with grouped sidebar navigation (`DocsLayout`).
 */
export function DocsLayout(options: DocsLayoutOptions): string {
  let siteTitle = 'TanStack CMS'
  let tagline: string | undefined
  let adminHref = '/content'
  try {
    const theme = getTheme()
    siteTitle = theme.name
    tagline = theme.tagline
    adminHref = adminPath('/content')
  } catch {
    // fallback
  }

  const canReadAdmin =
    options.canReadAdmin ?? getCmsAuthContext().can('content.read')
  const groups = buildDocsSidebarTree(options.pages)
  const normActive = options.activeSlug.replace(/^\/|\/$/g, '')

  const groupsHtml = groups
    .map((g) => {
      const labelHtml = g.label
        ? `<div class="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider" style="color: var(--cms-muted)">${escapeHtml(g.label)}</div>`
        : ''
      const itemsHtml = g.pages
        .map((p) => {
          const clean = p.slug.replace(/^\/|\/$/g, '')
          const active = clean === normActive
          const href = p.slug === '/' ? '/' : `/p/${escapeHtml(clean)}`
          const style = active
            ? 'background: var(--cms-accent-soft); color: var(--cms-accent)'
            : 'color: var(--cms-fg)'
          const draftBadge = !p.published
            ? `<span class="text-[10px] uppercase" style="color: var(--cms-muted)">draft</span>`
            : ''
          return `<li><a href="${href}" style="${style}" class="flex items-center justify-between rounded-md px-2.5 py-1.5 text-sm font-medium transition hover:opacity-90"><span>${escapeHtml(p.sidebarLabel || p.title)}</span>${draftBadge}</a></li>`
        })
        .join('')
      return `<div>${labelHtml}<ul class="space-y-0.5">${itemsHtml}</ul></div>`
    })
    .join('')

  const adminLink = canReadAdmin
    ? `<a href="${escapeHtml(adminHref)}" style="border-color: var(--cms-border); color: var(--cms-fg); background: var(--cms-surface)" class="rounded-md border px-3 py-1 text-xs font-medium">Edit docs →</a>`
    : ''

  return `<div class="min-h-screen" style="background: var(--cms-bg); color: var(--cms-fg)"><header class="sticky top-0 z-20 border-b backdrop-blur" style="background: color-mix(in srgb, var(--cms-header-bg) 90%, transparent); border-color: var(--cms-border)"><div class="mx-auto flex max-w-7xl items-center justify-between px-6 py-3.5"><div class="flex items-baseline gap-3"><a href="/" class="text-base font-bold tracking-tight" style="color: var(--cms-heading); font-family: var(--cms-font-heading)">${escapeHtml(siteTitle)}</a>${tagline ? `<span class="hidden text-xs sm:inline" style="color: var(--cms-muted)">${escapeHtml(tagline)}</span>` : ''}</div><nav class="flex items-center gap-3 text-sm"><a href="/blog" class="hover:opacity-80" style="color: var(--cms-muted)">Changelog</a>${options.headerSlotHtml ?? ''}${adminLink}</nav></div></header><div class="mx-auto grid max-w-7xl grid-cols-1 lg:grid-cols-[16rem_minmax(0,1fr)]"><aside class="border-b px-5 py-6 lg:sticky lg:top-[53px] lg:h-[calc(100vh-53px)] lg:overflow-y-auto lg:border-b-0 lg:border-r" style="background: var(--cms-sidebar-bg); border-color: var(--cms-border)"><nav class="space-y-6 text-sm"><a href="/" style="${normActive === '' ? 'background: var(--cms-accent-soft); color: var(--cms-accent)' : 'color: var(--cms-fg)'}" class="block rounded-md px-2.5 py-1.5 font-medium transition">Overview</a>${groupsHtml}</nav></aside><main class="min-w-0 px-6 py-10 lg:px-12">${options.bodyHtml ?? ''}</main></div></div>`
}
