/**
 * React renderers for the Summit Home Services marketing blocks, plus the
 * public site shell. `createRoutes(definition, { renderers })` binds these so
 * the admin preview uses them; the public routes also pass them to `BlocksView`
 * directly. Each block is a full-bleed band that owns its own background and
 * inner max-width, so the stack reads like a modern SaaS marketing site.
 */
import { useState } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { getTheme } from '@tanstack/cms-core'
import { defineRenderers } from '@tanstack/cms-ui-react'
import { Markdown } from '@tanstack/cms-ui-react'
import type { BlockRendererProps } from '@tanstack/cms-ui-react'
import { siteNav } from './cms.config'

/* ----------------------------- helpers ----------------------------- */

const str = (b: Record<string, unknown>, k: string, d = '') =>
  typeof b[k] === 'string' ? (b[k] as string) : d
const items = (b: Record<string, unknown>, k = 'items') =>
  (Array.isArray(b[k]) ? b[k] : []) as Array<Record<string, unknown>>

const NAVY = 'var(--cms-heading)' // #1e3a8a — brand-blue backgrounds (hero, CTA, footer)
const HEADING = '#0f172a' // heading text color (slate-900), matching the WP reference
const ACCENT = 'var(--cms-accent)'
const SOFT = '#f1f5f9'
// WordPress/Astra's default link blue — the color its hero/CTA "Call" buttons
// fall back to. Replicated so the buttons match the WP build exactly.
const WPBLUE = '#046bd2'
// Astra's active/current nav-link color (slightly different blue than the button).
const NAVBLUE = '#045cb4'

function Container({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={`mx-auto w-full max-w-[1240px] px-6 ${className}`}>
      {children}
    </div>
  )
}

/* ------------------------------ shell ------------------------------- */

// Nav order lives in cms.config.ts (siteNav) so it is easy to adjust to match
// a given WordPress site. The desktop header uses the primary order; the mobile
// hamburger uses the (separate) mobile order, mirroring WordPress's two menus.
export function SummitShell({ children }: { children: React.ReactNode }) {
  const { name, footer } = getTheme()
  const [menuOpen, setMenuOpen] = useState(false)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)
  return (
    <div className="flex min-h-screen flex-col bg-[var(--cms-bg)]">
      <header className="border-b border-[var(--cms-border)] bg-white">
        <div className="mx-auto flex h-20 w-full max-w-[1240px] items-center gap-6 px-6">
          <a
            href="/"
            className="shrink-0 whitespace-nowrap"
            style={{
              // WP's Astra site-title renders #1e293b (slightly lighter than the
              // #0f172a body headings); match it exactly.
              color: '#1e293b',
              fontSize: '26px',
              fontWeight: 600,
              fontFamily: 'var(--cms-font-heading)',
            }}
          >
            {name}
          </a>
          <nav className="ml-auto hidden shrink-0 items-center gap-7 min-[921px]:flex">
            {siteNav.primary.map((n) => (
              <a
                key={n.href}
                href={n.href}
                className="whitespace-nowrap text-[16px] hover:text-[var(--cms-accent)]"
                style={{ color: isActive(n.href) ? NAVBLUE : 'var(--cms-fg)' }}
              >
                {n.label}
              </a>
            ))}
          </nav>
          <button
            type="button"
            aria-label="Toggle menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--cms-border)] min-[921px]:hidden"
            style={{ color: HEADING }}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              {menuOpen ? (
                <>
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="6" y1="18" x2="18" y2="6" />
                </>
              ) : (
                <>
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </>
              )}
            </svg>
          </button>
        </div>
        {menuOpen && (
          <div className="border-t border-[var(--cms-border)] bg-white min-[921px]:hidden">
            <nav className="mx-auto flex max-w-[1240px] flex-col px-6 py-2">
              {siteNav.mobile.map((n) => (
                <a
                  key={n.href}
                  href={n.href}
                  onClick={() => setMenuOpen(false)}
                  className="border-b border-[var(--cms-border)] py-3 font-medium text-[var(--cms-fg)] last:border-0"
                >
                  {n.label}
                </a>
              ))}
            </nav>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {/* Minimal centered footer bar, matching the WordPress/Astra default. */}
      <footer className="border-t border-[var(--cms-border)] bg-white">
        <Container className="py-10 text-center text-[16px] text-[var(--cms-fg)]">
          {footer || `© ${name}`}
        </Container>
      </footer>
    </div>
  )
}

/**
 * The page-title bar WordPress/Astra prints above each page's content (the
 * "Home", "Services" … heading). Replicated to match the WP build's layout.
 */
export function PageTitleBar({ title }: { title: string }) {
  return (
    <div className="bg-white">
      {/* WP/Astra prints the page title flush under the header (0px above) with
          24px below before the content starts; match that, not a roomier bar. */}
      <Container className="pt-0 pb-6">
        <h1
          style={{
            fontSize: '32px',
            fontWeight: 600,
            lineHeight: 1.2,
            color: '#0f172a',
          }}
        >
          {title}
        </h1>
      </Container>
    </div>
  )
}

/* ------------------------------ blocks ------------------------------ */

function Hero({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const light = str(b, 'tone') === 'light'
  const badge = str(b, 'badge')
  const primaryLabel = str(b, 'primaryLabel')
  const secondaryLabel = str(b, 'secondaryLabel')
  // Match the WordPress/Astra cover: a fixed min-height with the content
  // vertically centered, 48px padding, and a fixed heading size per page.
  const minHeight =
    typeof b.minHeight === 'number' ? (b.minHeight as number) : 320
  const headingSize =
    typeof b.headingSize === 'number' ? (b.headingSize as number) : 48
  return (
    <section
      className="flex items-center"
      style={{ background: light ? '#fff' : NAVY, minHeight }}
    >
      <div className="w-full px-12 py-12 text-center">
        {badge && (
          <p
            className="mb-4 font-bold uppercase"
            style={{ color: ACCENT, fontSize: '15px', letterSpacing: '2px' }}
          >
            {badge}
          </p>
        )}
        <h1
          className="font-extrabold"
          style={{
            color: light ? HEADING : '#fff',
            // WordPress sets this as a fixed inline px size (no fluid clamp), so
            // Astra never scales it down — hold the same fixed size for parity.
            fontSize: `${headingSize}px`,
            lineHeight: 1.4,
          }}
        >
          {str(b, 'heading')}
        </h1>
        {str(b, 'subheading') && (
          <p
            className="mt-5"
            style={{
              color: light ? 'var(--cms-muted)' : '#c7d2fe',
              fontSize: '20px',
              lineHeight: 1.65,
            }}
          >
            {str(b, 'subheading')}
          </p>
        )}
        {(primaryLabel || secondaryLabel) && (
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            {primaryLabel && (
              <a
                href={str(b, 'primaryHref', '#')}
                className="rounded px-[30px] py-[15px] font-bold leading-none text-white shadow-sm"
                style={{ background: ACCENT }}
              >
                {primaryLabel}
              </a>
            )}
            {secondaryLabel && (
              <a
                href={str(b, 'secondaryHref', '#')}
                className="rounded px-[30px] py-[15px] font-medium leading-none text-white"
                style={{ background: WPBLUE }}
              >
                {secondaryLabel}
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function StatBar({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const list = items(b)
  // "panel" = a navy band of big orange numbers (About page stats).
  if (str(b, 'variant') === 'panel') {
    return (
      <section style={{ background: NAVY }}>
        {/* WordPress/Gutenberg columns are binary: N-across at >=782px, a single
            column below. Mirror that exact breakpoint instead of Tailwind's
            sm/lg (640/1024), which would show 2-up in the 782-1023 band. */}
        <Container className="grid grid-cols-1 gap-8 py-11 text-center min-[782px]:grid-cols-4">
          {list.map((it, i) => (
            <div key={i}>
              <div
                className="font-extrabold"
                style={{
                  color: ACCENT,
                  fontSize: '40px',
                  lineHeight: 1.1,
                  fontFamily: 'var(--cms-font-heading)',
                }}
              >
                {str(it, 'emphasis')}
              </div>
              <div className="mt-1 text-[#c7d2fe]">{str(it, 'label')}</div>
            </div>
          ))}
        </Container>
      </section>
    )
  }
  // default "bar" = a white row of inline trust stats (Home page).
  // No bottom divider: the WordPress trust row has no rule under it either.
  return (
    <section className="bg-white">
      <Container className="grid grid-cols-1 gap-5 py-8 text-center min-[782px]:grid-cols-4">
        {list.map((it, i) => (
          <p
            key={i}
            className="text-[17px] leading-[1.65] text-[var(--cms-fg)]"
          >
            {str(it, 'icon') && <span className="mr-1">{str(it, 'icon')}</span>}
            <strong style={{ color: HEADING }}>
              {str(it, 'emphasis')}
            </strong>{' '}
            {str(it, 'label')}
          </p>
        ))}
      </Container>
    </section>
  )
}

function SectionIntro({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const left = str(b, 'align') === 'left'
  const soft = str(b, 'surface') === 'soft'
  return (
    <section
      style={soft ? { background: SOFT } : undefined}
      className={soft ? '' : 'bg-white'}
    >
      <Container className={`py-6 ${left ? '' : 'text-center'}`}>
        {str(b, 'eyebrow') && (
          <p
            className="font-bold uppercase"
            style={{ color: ACCENT, fontSize: '15px', letterSpacing: '2px' }}
          >
            {str(b, 'eyebrow')}
          </p>
        )}
        {str(b, 'heading') && (
          <h2
            className="mt-2 font-extrabold"
            style={{ color: HEADING, fontSize: '34px', lineHeight: 1.3 }}
          >
            {str(b, 'heading')}
          </h2>
        )}
        {str(b, 'subheading') && (
          <p
            className={`mt-3 text-[var(--cms-muted)] ${left ? '' : 'mx-auto max-w-2xl'}`}
          >
            {str(b, 'subheading')}
          </p>
        )}
      </Container>
    </section>
  )
}

// A detailed service section: optional heading + intro, then a row of cards
// where each card is a sub-service title and a bullet list (the Services page).
function ServiceSection({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const cards = items(b, 'cards')
  const soft = str(b, 'surface') === 'soft'
  // When the cards ARE the top-level categories (no section heading above them,
  // e.g. Water Heaters / Drain Cleaning), WordPress titles them as h3/26px
  // rather than the h4/18px used for sub-service cards.
  const bigTitles = b.bigTitles === true
  return (
    <section
      style={soft ? { background: SOFT } : undefined}
      className={soft ? '' : 'bg-white'}
    >
      <Container className="py-8">
        {str(b, 'heading') && (
          <h3
            className="font-extrabold"
            style={{ color: HEADING, fontSize: '26px', lineHeight: 1.3 }}
          >
            {str(b, 'heading')}
          </h3>
        )}
        {str(b, 'intro') && (
          <p className="mt-2 max-w-3xl text-[var(--cms-muted)]">
            {str(b, 'intro')}
          </p>
        )}
        <div className="mt-6 grid grid-cols-1 gap-6 min-[782px]:grid-cols-3">
          {cards.map((c, i) => {
            const bullets = (
              Array.isArray(c.bullets) ? c.bullets : []
            ) as Array<Record<string, unknown>>
            return (
              <div
                key={i}
                className="rounded-xl border border-[var(--cms-border)] bg-white p-7"
              >
                {bigTitles ? (
                  // WordPress renders these top-level cards as h3/22px at the
                  // default heading weight (600), not a heavier 26px.
                  <h3
                    className="font-semibold"
                    style={{
                      color: HEADING,
                      fontSize: '22px',
                      lineHeight: 1.3,
                    }}
                  >
                    {str(c, 'title')}
                  </h3>
                ) : (
                  <h4
                    className="font-semibold"
                    style={{
                      color: HEADING,
                      fontSize: '18px',
                      lineHeight: 1.3,
                    }}
                  >
                    {str(c, 'title')}
                  </h4>
                )}
                {str(c, 'body') && (
                  <p className="mt-2 text-[var(--cms-muted)]">
                    {str(c, 'body')}
                  </p>
                )}
                {bullets.length > 0 && (
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-[var(--cms-muted)]">
                    {bullets.map((bl, j) => (
                      <li key={j}>{str(bl, 'text')}</li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      </Container>
    </section>
  )
}

function FeatureGrid({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const list = items(b)
  const soft = str(b, 'surface') === 'soft'
  const card = b.card !== false
  // Match Gutenberg's single 782px stacking breakpoint (see StatBar) rather
  // than Tailwind's sm/lg, so column counts track the WordPress reference.
  const cols =
    str(b, 'columns') === '4'
      ? 'grid-cols-1 min-[782px]:grid-cols-4'
      : 'grid-cols-1 min-[782px]:grid-cols-3'
  const ctaLabel = str(b, 'ctaLabel')
  const titleSize =
    typeof b.titleSize === 'number' ? (b.titleSize as number) : 22
  return (
    <section style={{ background: soft ? SOFT : '#fff' }}>
      <Container className="py-12">
        {str(b, 'eyebrow') && (
          <p
            className="text-center font-bold uppercase"
            style={{ color: ACCENT, fontSize: '15px', letterSpacing: '2px' }}
          >
            {str(b, 'eyebrow')}
          </p>
        )}
        {str(b, 'heading') && (
          <h2
            className="mt-2 text-center font-extrabold"
            style={{ color: HEADING, fontSize: '36px', lineHeight: 1.3 }}
          >
            {str(b, 'heading')}
          </h2>
        )}
        {str(b, 'subheading') && (
          <p className="mx-auto mt-3 max-w-2xl text-center text-[var(--cms-muted)]">
            {str(b, 'subheading')}
          </p>
        )}
        <div className={`mt-10 grid gap-6 ${cols}`}>
          {list.map((it, i) => (
            <div
              key={i}
              className={
                card
                  ? 'rounded-xl border border-[var(--cms-border)] bg-white p-7'
                  : ''
              }
            >
              <h3
                className="flex items-center gap-2 font-semibold"
                style={{
                  color: HEADING,
                  fontSize: `${titleSize}px`,
                  lineHeight: 1.3,
                }}
              >
                {str(it, 'icon') && <span>{str(it, 'icon')}</span>}
                {str(it, 'title')}
              </h3>
              <p className="mt-3 text-[var(--cms-muted)]">{str(it, 'body')}</p>
            </div>
          ))}
        </div>
        {ctaLabel && (
          <div className="mt-10 text-center">
            <a
              href={str(b, 'ctaHref', '#')}
              className="inline-block rounded px-[30px] py-[15px] font-bold leading-none text-white"
              style={{ background: NAVY }}
            >
              {ctaLabel}
            </a>
          </div>
        )}
      </Container>
    </section>
  )
}

function Testimonials({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const list = items(b)
  return (
    <section className="bg-white">
      <Container className="py-12">
        {str(b, 'heading') && (
          <h2
            className="text-center font-extrabold"
            style={{ color: HEADING, fontSize: '34px', lineHeight: 1.3 }}
          >
            {str(b, 'heading')}
          </h2>
        )}
        {str(b, 'subheading') && (
          <p className="mx-auto mt-3 max-w-2xl text-center text-[var(--cms-muted)]">
            {str(b, 'subheading')}
          </p>
        )}
        <div className="mt-10 grid grid-cols-1 gap-6 min-[782px]:grid-cols-3">
          {list.map((it, i) => (
            <figure
              key={i}
              className="rounded-xl border border-[var(--cms-border)] bg-[color:var(--cms-bg)] p-7"
            >
              <div className="text-lg" style={{ color: ACCENT }}>
                ★★★★★
              </div>
              <blockquote className="mt-3 text-[var(--cms-fg)]">
                “{str(it, 'quote')}”
              </blockquote>
              <figcaption
                className="mt-4 text-sm font-semibold"
                style={{ color: HEADING }}
              >
                {str(it, 'name')}
                {str(it, 'city') && (
                  <span className="font-normal text-[var(--cms-muted)]">
                    {' '}
                    · {str(it, 'city')}
                  </span>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      </Container>
    </section>
  )
}

function CtaBand({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const navy = str(b, 'tone') === 'navy'
  const label = str(b, 'buttonLabel')
  const label2 = str(b, 'button2Label')
  const btnBg = navy ? ACCENT : NAVY
  return (
    <section
      style={{ background: navy ? NAVY : ACCENT }}
      className="text-white"
    >
      <div className="mx-auto max-w-4xl px-6 py-12 text-center">
        <h2
          className="font-extrabold text-white"
          style={{ fontSize: '30px', lineHeight: 1.3 }}
        >
          {str(b, 'heading')}
        </h2>
        {str(b, 'subheading') && (
          <p className="mx-auto mt-3 max-w-2xl text-white/90">
            {str(b, 'subheading')}
          </p>
        )}
        {(label || label2) && (
          <div className="mt-6 flex flex-wrap justify-center gap-4">
            {label && (
              <a
                href={str(b, 'buttonHref', '/contact')}
                className="inline-block rounded px-[30px] py-[15px] font-bold leading-none text-white"
                style={{ background: btnBg }}
              >
                {label}
              </a>
            )}
            {label2 && (
              <a
                href={str(b, 'button2Href', '#')}
                className="inline-block rounded px-[30px] py-[15px] font-bold leading-none text-white"
                style={{ background: btnBg }}
              >
                {label2}
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function Prose({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const soft = str(b, 'surface') === 'soft'
  const center = str(b, 'align') === 'center'
  return (
    <section
      style={soft ? { background: SOFT } : undefined}
      className={soft ? '' : 'bg-white'}
    >
      <div
        className={`mx-auto max-w-3xl px-6 py-14 ${center ? 'text-center' : ''}`}
      >
        {str(b, 'heading') && (
          <h2
            className="mb-6 text-3xl font-extrabold"
            style={{ color: HEADING }}
          >
            {str(b, 'heading')}
          </h2>
        )}
        <div className="summit-prose">
          <Markdown>{str(b, 'body')}</Markdown>
        </div>
      </div>
    </section>
  )
}

function ContactSplit({ block }: BlockRendererProps) {
  const b = block as Record<string, unknown>
  const [sent, setSent] = useState(false)
  return (
    <section className="bg-white">
      <Container className="grid grid-cols-1 gap-10 py-16 min-[782px]:grid-cols-2">
        <div>
          <h2 className="text-2xl font-extrabold" style={{ color: HEADING }}>
            {str(b, 'heading', 'Contact Details')}
          </h2>
          <div className="summit-prose mt-5">
            <Markdown>{str(b, 'details')}</Markdown>
          </div>
        </div>
        <div className="rounded-xl border border-[var(--cms-border)] bg-[color:var(--cms-bg)] p-7">
          <h3 className="text-xl font-bold" style={{ color: HEADING }}>
            {str(b, 'formTitle', 'Send Us a Message')}
          </h3>
          {str(b, 'formIntro') && (
            <p className="mt-2 text-[var(--cms-muted)]">
              {str(b, 'formIntro')}
            </p>
          )}
          {sent ? (
            <p
              className="mt-6 rounded-lg bg-[var(--cms-accent-soft)] p-4 font-medium"
              style={{ color: HEADING }}
            >
              Thanks! A real local person will get right back to you.
            </p>
          ) : (
            <form
              className="mt-5 grid gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                setSent(true)
              }}
            >
              <label
                className="grid gap-1 text-sm font-semibold"
                style={{ color: HEADING }}
              >
                Name
                <input
                  required
                  name="name"
                  className="rounded-lg border border-[var(--cms-border)] px-3 py-2 font-normal"
                />
              </label>
              <label
                className="grid gap-1 text-sm font-semibold"
                style={{ color: HEADING }}
              >
                Email
                <input
                  required
                  type="email"
                  name="email"
                  className="rounded-lg border border-[var(--cms-border)] px-3 py-2 font-normal"
                />
              </label>
              <label
                className="grid gap-1 text-sm font-semibold"
                style={{ color: HEADING }}
              >
                Phone
                <input
                  name="phone"
                  className="rounded-lg border border-[var(--cms-border)] px-3 py-2 font-normal"
                />
              </label>
              <label
                className="grid gap-1 text-sm font-semibold"
                style={{ color: HEADING }}
              >
                How can we help?
                <textarea
                  required
                  name="message"
                  rows={5}
                  className="rounded-lg border border-[var(--cms-border)] px-3 py-2 font-normal"
                />
              </label>
              <button
                type="submit"
                className="rounded px-[30px] py-[15px] font-bold leading-none text-white"
                style={{ background: ACCENT }}
              >
                {str(b, 'submitLabel', 'Request a Free Quote')}
              </button>
            </form>
          )}
        </div>
      </Container>
    </section>
  )
}

export const renderers = defineRenderers({
  blocks: {
    hero: Hero,
    statBar: StatBar,
    sectionIntro: SectionIntro,
    featureGrid: FeatureGrid,
    serviceSection: ServiceSection,
    testimonials: Testimonials,
    ctaBand: CtaBand,
    prose: Prose,
    contactSplit: ContactSplit,
  },
})
