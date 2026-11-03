import { Marked } from 'marked'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import type { HighlighterCore } from 'shiki/core'
import type { CodeDocPage } from './code-docs.functions'

const THEME = 'vitesse-dark'

const pages = import.meta.glob<string>('./docs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const sources = import.meta.glob<string>('./**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** `<!-- @source flows/product.ts -->` on its own line, path relative to `src/`. */
const SOURCE_DIRECTIVE = /^<!--\s*@source\s+(\S+)\s*-->$/gm

/** Replaces each `@source` directive with a fenced block holding that file's current contents. */
export function expandSourceDirectives(markdown: string): string {
  return markdown.replace(SOURCE_DIRECTIVE, (_, path: string) => {
    const code = sources[`./${path}`]
    if (code === undefined) {
      throw new Error(`@source ${path} does not match a file in src/`)
    }
    const longestRun = Math.max(
      0,
      ...(code.match(/`+/g) ?? []).map((run) => run.length),
    )
    const fence = '`'.repeat(Math.max(3, longestRun + 1))
    const lang = path.endsWith('.tsx') ? 'tsx' : 'ts'
    return `${fence}${lang} file=src/${path}\n${code.trimEnd()}\n${fence}`
  })
}

let highlighter: Promise<HighlighterCore> | undefined

function getHighlighter() {
  highlighter ??= createHighlighterCore({
    themes: [import('shiki/themes/vitesse-dark.mjs')],
    langs: [
      import('shiki/langs/typescript.mjs'),
      import('shiki/langs/tsx.mjs'),
    ],
    engine: createJavaScriptRegexEngine(),
  })
  return highlighter
}

function escapeHtml(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

async function render(page: CodeDocPage): Promise<string> {
  const markdown = pages[`./docs/${page}.md`]
  if (markdown === undefined) throw new Error(`Missing docs/${page}.md`)
  const shiki = await getHighlighter()
  const loaded = shiki.getLoadedLanguages()

  const marked = new Marked({
    renderer: {
      code({ text, lang }) {
        const [language = 'text', ...meta] = (lang ?? '').split(/\s+/)
        const file = meta
          .find((part) => part.startsWith('file='))
          ?.slice('file='.length)
        const html = shiki.codeToHtml(text, {
          lang: loaded.includes(language) ? language : 'text',
          theme: THEME,
        })
        if (!file) return html
        return `<figure class="code-file"><figcaption>${escapeHtml(file)}</figcaption>${html}</figure>`
      },
    },
  })
  return marked.parse(expandSourceDirectives(markdown), { async: false })
}

const rendered = new Map<CodeDocPage, Promise<string>>()

/** Markdown for one variant page, with real sources inlined and highlighted. */
export function renderCodeDoc(page: CodeDocPage): Promise<string> {
  let html = rendered.get(page)
  if (!html) {
    html = render(page).catch((error: unknown) => {
      rendered.delete(page)
      throw error
    })
    rendered.set(page, html)
  }
  return html
}
