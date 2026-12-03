/**
 * Runtime config for the docs previewer: the block palette, the AI adapter
 * (BYOK), a local dev identity, and the docs theme. The content model is in
 * ./cms.definition.ts; the data is loaded by the ingest walker, not seeded.
 *
 * Data dir: `DOCS_PREVIEW_DATA_DIR` → `CMS_DATA_DIR` → `<cwd>/.data`. The
 * launcher points this at a per-corpus directory so previewing a second docs
 * tree never collides with the first.
 */
import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { createServerOnlyFn } from '@tanstack/react-start'
import { definition } from './cms.definition'
import { askAgentConfig } from './agents/ask'

// A docs body is one Markdown blob; the UI renderer already handles the
// `richText` block, so the palette needs nothing more.
const blockTypes = [
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
  }),
]

let initialDataDir: string | undefined
if (typeof process !== 'undefined' && process.versions?.node) {
  initialDataDir =
    process.env.DOCS_PREVIEW_DATA_DIR || process.env.CMS_DATA_DIR || undefined
}

const corpusTitle =
  (typeof process !== 'undefined' && process.env?.DOCS_PREVIEW_TITLE) ||
  'Docs Preview'

/**
 * AI: Claude for the read-only `/ask` chat, enabled by a key from either the
 * environment or the `/ai-settings` page (see byok.server.ts). The factory is
 * wrapped in `createServerOnlyFn` so its body — and the `./byok.server` import
 * it pulls in — is stripped from the browser bundle; a bare `import()` is not
 * enough (TanStack Start's import-protection plugin statically denies any
 * client-reachable module that references a `*.server.*` file). Returns `null`
 * when no key resolves (AI surfaces hide, search keeps working).
 */
const ai = {
  textAdapter: createServerOnlyFn(async () => {
    const { resolveAnthropicKey, resolveModel } = await import('./byok.server')
    const key = resolveAnthropicKey()
    if (!key) return null
    const { createAnthropicChat } = await import('@tanstack/ai-anthropic')
    // createAnthropicChat takes an explicit credential (reads nothing from
    // env), so the same path serves both the env key and the pasted key.
    return createAnthropicChat(resolveModel() as 'claude-sonnet-4-6', key)
  }),
  agents: {
    ask: askAgentConfig,
  },
}

export const cms = defineCms(definition, {
  storage: createPgliteStorage,
  ...(initialDataDir ? { dataDir: initialDataDir } : {}),
  blockTypes,
  ai,
  // A single local identity. This is a maintainer's preview tool, not a
  // multi-user deployment; everything is read-only against the source tree.
  auth: {
    getUser: () => ({ id: 'docs-dev', name: 'Docs Dev', role: 'admin' }),
  },
  theme: {
    name: corpusTitle,
    tagline: 'Previewing a docs corpus in TanStack CMS.',
    variant: 'docs',
    // The tanstack.com look. Colours are the site's warm-neutral light palette;
    // the accent is the TanStack brand terracotta (tanstack.com themes links
    // per library — this picks one brand-consistent accent for any corpus).
    // Fonts match the site: Inter body, Bricolage Grotesque headings, IBM Plex
    // Mono code — loaded by `fontLinks` below and skinned in app.css.
    tokens: {
      bg: '#ffffff',
      surface: '#ffffff',
      fg: '#3e3529',
      heading: '#111111',
      muted: '#5a5042',
      border: '#eae5d7',
      accent: '#d3481b',
      'accent-fg': '#ffffff',
      'accent-soft': '#f5f2e9',
      'header-bg': '#ffffff',
      'sidebar-bg': '#ffffff',
      'font-body': "'Inter', ui-sans-serif, system-ui, sans-serif",
      'font-heading':
        "'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif",
      'font-mono':
        "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      radius: '0.5rem',
      'page-width': '82rem',
      'content-width': '46rem',
    },
    fontLinks: [
      'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,300;12..96,400;12..96,500;12..96,600;12..96,700;12..96,800&family=IBM+Plex+Mono:wght@300;400;500;600;700&family=Inter:wght@300;400;500;600;700&display=swap',
    ],
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
