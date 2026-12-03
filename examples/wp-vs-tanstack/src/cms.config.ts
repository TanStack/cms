/**
 * Runtime config for the Summit Home Services site: the marketing block
 * palette, the navy/orange theme, auth, and the seed content. The content model
 * is in ./cms.definition.ts; the React renderers for these blocks are in
 * ./cms.renderers.tsx.
 */
import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import type { CmsConfig } from '@tanstack/cms-core'
import { createCompatWpPlugin } from '@tanstack/cms-compat-wp'
import { definition, wpDefinition } from './cms.definition'
import { seedDocuments } from './seed-data'

const blockTypes = [
  defineBlock({
    type: 'hero',
    label: 'Hero',
    fields: [
      { name: 'badge', label: 'Eyebrow / Badge', type: 'text' },
      { name: 'heading', label: 'Heading', type: 'text', required: true },
      { name: 'subheading', label: 'Subheading', type: 'textarea' },
      {
        name: 'minHeight',
        label: 'Min Height (px)',
        type: 'number',
        defaultValue: 320,
      },
      {
        name: 'headingSize',
        label: 'Heading Size (px)',
        type: 'number',
        defaultValue: 48,
      },
      { name: 'primaryLabel', label: 'Primary Button Label', type: 'text' },
      { name: 'primaryHref', label: 'Primary Button Link', type: 'text' },
      { name: 'secondaryLabel', label: 'Secondary Button Label', type: 'text' },
      { name: 'secondaryHref', label: 'Secondary Button Link', type: 'text' },
      {
        name: 'tone',
        label: 'Tone',
        type: 'select',
        options: [
          { value: 'navy', label: 'Navy' },
          { value: 'light', label: 'Light' },
        ],
        defaultValue: 'navy',
      },
    ],
  }),
  defineBlock({
    type: 'statBar',
    label: 'Trust / Stat Bar',
    fields: [
      {
        name: 'variant',
        label: 'Style',
        type: 'select',
        options: [
          { value: 'bar', label: 'Inline bar (white)' },
          { value: 'panel', label: 'Big numbers (navy)' },
        ],
        defaultValue: 'bar',
      },
      {
        name: 'items',
        label: 'Items',
        type: 'array',
        fields: [
          { name: 'icon', label: 'Icon (emoji)', type: 'text' },
          { name: 'emphasis', label: 'Bold text / number', type: 'text' },
          { name: 'label', label: 'Label', type: 'text' },
        ],
      },
    ],
  }),
  defineBlock({
    type: 'sectionIntro',
    label: 'Section Intro',
    fields: [
      { name: 'eyebrow', label: 'Eyebrow', type: 'text' },
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'subheading', label: 'Subheading', type: 'textarea' },
      {
        name: 'align',
        label: 'Align',
        type: 'select',
        options: [
          { value: 'center', label: 'Center' },
          { value: 'left', label: 'Left' },
        ],
        defaultValue: 'center',
      },
      {
        name: 'surface',
        label: 'Background',
        type: 'select',
        options: [
          { value: 'plain', label: 'White' },
          { value: 'soft', label: 'Soft gray' },
        ],
        defaultValue: 'plain',
      },
    ],
  }),
  defineBlock({
    type: 'serviceSection',
    label: 'Service Section',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'intro', label: 'Intro', type: 'textarea' },
      {
        name: 'bigTitles',
        label: 'Large card titles (h3)',
        type: 'boolean',
        defaultValue: false,
      },
      {
        name: 'surface',
        label: 'Background',
        type: 'select',
        options: [
          { value: 'plain', label: 'White' },
          { value: 'soft', label: 'Soft gray' },
        ],
        defaultValue: 'plain',
      },
      {
        name: 'cards',
        label: 'Cards',
        type: 'array',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'body', label: 'Body', type: 'textarea' },
          {
            name: 'bullets',
            label: 'Bullets',
            type: 'array',
            fields: [{ name: 'text', label: 'Text', type: 'text' }],
          },
        ],
      },
    ],
  }),
  defineBlock({
    type: 'featureGrid',
    label: 'Feature / Service Grid',
    fields: [
      { name: 'eyebrow', label: 'Eyebrow', type: 'text' },
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'subheading', label: 'Subheading', type: 'textarea' },
      {
        name: 'columns',
        label: 'Columns',
        type: 'select',
        options: [
          { value: '3', label: 'Three' },
          { value: '4', label: 'Four' },
        ],
        defaultValue: '3',
      },
      {
        name: 'surface',
        label: 'Background',
        type: 'select',
        options: [
          { value: 'plain', label: 'White' },
          { value: 'soft', label: 'Soft gray' },
        ],
        defaultValue: 'plain',
      },
      {
        name: 'card',
        label: 'Show as cards',
        type: 'boolean',
        defaultValue: true,
      },
      {
        name: 'titleSize',
        label: 'Card Title Size (px)',
        type: 'number',
        defaultValue: 22,
      },
      {
        name: 'items',
        label: 'Items',
        type: 'array',
        fields: [
          { name: 'icon', label: 'Icon (emoji)', type: 'text' },
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'body', label: 'Body', type: 'textarea' },
        ],
      },
      { name: 'ctaLabel', label: 'CTA Label', type: 'text' },
      { name: 'ctaHref', label: 'CTA Link', type: 'text' },
    ],
  }),
  defineBlock({
    type: 'testimonials',
    label: 'Testimonials',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'subheading', label: 'Subheading', type: 'textarea' },
      {
        name: 'items',
        label: 'Reviews',
        type: 'array',
        fields: [
          { name: 'quote', label: 'Quote', type: 'textarea' },
          { name: 'name', label: 'Name', type: 'text' },
          { name: 'city', label: 'City', type: 'text' },
        ],
      },
    ],
  }),
  defineBlock({
    type: 'ctaBand',
    label: 'CTA Band',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text', required: true },
      { name: 'subheading', label: 'Subheading', type: 'textarea' },
      { name: 'buttonLabel', label: 'Button Label', type: 'text' },
      { name: 'buttonHref', label: 'Button Link', type: 'text' },
      { name: 'button2Label', label: 'Second Button Label', type: 'text' },
      { name: 'button2Href', label: 'Second Button Link', type: 'text' },
      {
        name: 'tone',
        label: 'Tone',
        type: 'select',
        options: [
          { value: 'orange', label: 'Orange' },
          { value: 'navy', label: 'Navy' },
        ],
        defaultValue: 'orange',
      },
    ],
  }),
  defineBlock({
    type: 'prose',
    label: 'Prose',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'body', label: 'Body (Markdown)', type: 'markdown' },
      {
        name: 'align',
        label: 'Align',
        type: 'select',
        options: [
          { value: 'left', label: 'Left' },
          { value: 'center', label: 'Center' },
        ],
        defaultValue: 'left',
      },
      {
        name: 'surface',
        label: 'Background',
        type: 'select',
        options: [
          { value: 'plain', label: 'White' },
          { value: 'soft', label: 'Soft gray' },
        ],
        defaultValue: 'plain',
      },
    ],
  }),
  defineBlock({
    type: 'contactSplit',
    label: 'Contact + Form',
    fields: [
      { name: 'heading', label: 'Details Heading', type: 'text' },
      { name: 'details', label: 'Details (Markdown)', type: 'markdown' },
      { name: 'formTitle', label: 'Form Heading', type: 'text' },
      { name: 'formIntro', label: 'Form Intro', type: 'textarea' },
      { name: 'submitLabel', label: 'Submit Button Label', type: 'text' },
    ],
  }),
]

/**
 * Site navigation, kept here as plain userland config so the order is easy to
 * adjust without touching the renderer. The reference WordPress build has two
 * separate menus: the desktop primary menu (hand-ordered, Home-first) and the
 * mobile off-canvas menu (Astra's alphabetical page-list fallback). We match
 * both exactly. Reorder these arrays to match whatever a given WordPress site
 * has; the shell in cms.renderers.tsx renders them as-is.
 */
export const siteNav = {
  // Desktop header menu — WordPress primary menu order.
  primary: [
    { label: 'Home', href: '/' },
    { label: 'Services', href: '/services' },
    { label: 'About', href: '/about' },
    { label: 'Reviews', href: '/reviews' },
    { label: 'Blog', href: '/blog' },
    { label: 'Contact', href: '/contact' },
  ],
  // Mobile hamburger / off-canvas menu — WordPress renders this alphabetically.
  mobile: [
    { label: 'About', href: '/about' },
    { label: 'Blog', href: '/blog' },
    { label: 'Contact', href: '/contact' },
    { label: 'Home', href: '/' },
    { label: 'Reviews', href: '/reviews' },
    { label: 'Services', href: '/services' },
  ],
}

// Local dev defaults the caller to a staff admin so the admin surface (/cms)
// is reachable for the editing-experience comparison. The public marketing
// routes render the same regardless of who's looking.
const auth: NonNullable<CmsConfig['auth']> = {
  getUser: ({ request }) => {
    const role = request.headers.get('x-cms-role')
    if (role === 'anonymous') return null
    return { id: 'staff', name: 'Summit Staff', role: 'admin' }
  },
}

export const cms = defineCms(definition, {
  storage: createPgliteStorage,
  blockTypes,
  // WordPress-compatibility plugin: the server-side preview op behind the
  // "WP Import" wizard (its admin route is registered via the definition). Pass
  // the same `wpDefinition` object that's in the definition's plugins.
  plugins: [createCompatWpPlugin(wpDefinition)],
  auth,
  seed: { documents: seedDocuments },
  seo: { siteUrl: 'http://localhost:3020' },
  theme: {
    name: 'Summit Home Services',
    tagline: 'Heating, Cooling & Plumbing',
    variant: 'default',
    footer: 'Copyright © 2026 Summit Home Services · Powered by TanStack CMS',
    // Load the same Google web fonts the frozen WordPress reference uses
    // (Poppins headings + Inter body). Rendered as <link> by the root route.
    fontLinks: [
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Poppins:wght@500;600;700;800&display=swap',
    ],
    tokens: {
      bg: '#ffffff',
      surface: '#ffffff',
      // Match the frozen WordPress/Astra reference: Inter body @ #475569,
      // Poppins headings @ #0f172a, deep-blue #1e3a8a brand, orange #f97316 accent.
      fg: '#475569',
      heading: '#1e3a8a',
      muted: '#475569',
      border: '#e2e8f0',
      accent: '#f97316',
      'accent-fg': '#ffffff',
      'accent-soft': '#ffedd5',
      'header-bg': '#ffffff',
      radius: '0.75rem',
      'font-body':
        "'Inter', -apple-system, system-ui, 'Segoe UI', Roboto, sans-serif",
      'font-heading':
        "'Poppins', -apple-system, system-ui, 'Segoe UI', sans-serif",
      'page-width': '1240px',
      'content-width': '46rem',
    },
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
