import { readFileSync, readdirSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { expandSourceDirectives, renderCodeDoc } from '../src/code-docs.server'
import type { CodeDocPage } from '../src/code-docs.functions'

const srcDir = new URL('../src/', import.meta.url)
const pages = readdirSync(new URL('docs/', srcDir)).map(
  (file) => file.replace(/\.md$/, '') as CodeDocPage,
)

function sourcePaths(page: CodeDocPage) {
  const markdown = readFileSync(new URL(`docs/${page}.md`, srcDir), 'utf8')
  return [...markdown.matchAll(/<!--\s*@source\s+(\S+)\s*-->/g)].map(
    (match) => match[1]!,
  )
}

function codeText(html: string) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
}

describe('variant source panels', () => {
  // Shiki's first highlighter load can take seconds on a busy CI runner.
  beforeAll(() => renderCodeDoc(pages[0]!), 30_000)

  it('has a page for every variant', () => {
    expect(pages.sort()).toEqual([
      'account',
      'entertainment',
      'merged',
      'product',
    ])
  })

  it.each(pages)(
    '%s inlines its sources verbatim and highlighted',
    async (page) => {
      const html = await renderCodeDoc(page)
      const paths = sourcePaths(page)
      expect(paths.length).toBeGreaterThan(0)

      const figures = html.match(
        /<figure class="code-file">[\s\S]*?<\/figure>/g,
      )
      expect(figures).toHaveLength(paths.length)
      figures!.forEach((figure, index) => {
        const path = paths[index]!
        expect(figure).toContain(`<figcaption>src/${path}</figcaption>`)
        expect(figure).toContain('class="shiki vitesse-dark"')
        const source = readFileSync(new URL(path, srcDir), 'utf8').trimEnd()
        expect(
          codeText(figure.replace(/<figcaption>.*?<\/figcaption>/, '')),
        ).toBe(source)
      })
    },
  )

  it('shows the provider and server function on the product page', () => {
    expect(sourcePaths('product')).toEqual(
      expect.arrayContaining([
        'flows/product.ts',
        'controls/team-picker.ts',
        'onboarding-provider.ts',
        'onboarding.functions.ts',
        'model.server.ts',
      ]),
    )
  })

  it('rejects a directive that names a missing file', () => {
    expect(() => expandSourceDirectives('<!-- @source nope.ts -->')).toThrow(
      /does not match a file/,
    )
  })
})
