/**
 * Input → output fixtures for every registered codemod:
 *
 *   scripts/codemods/__fixtures__/<codemod>/<case>.input.<ext>
 *   scripts/codemods/__fixtures__/<codemod>/<case>.output.<ext>
 *
 * `.md` fixtures run through the Markdown code-block path. A case with no
 * `.output` file must come through unchanged. An optional
 * `<case>.warnings.json` lists the expected warnings.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CODEMODS } from './index'
import { transformMarkdown, transformSource } from './lib/harness'

const FIXTURES = join(import.meta.dirname, '__fixtures__')

function casesFor(
  name: string,
): Array<{ id: string; input: string; ext: string }> {
  const dir = join(FIXTURES, name)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((f) => /^(.+)\.input\.(\w+)$/.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([file, id, ext]) => ({ id: id!, ext: ext!, input: join(dir, file!) }))
}

it('every registered codemod has fixtures', () => {
  const missing = Object.keys(CODEMODS).filter((n) => !casesFor(n).length)
  expect(missing).toEqual([])
})

for (const codemod of Object.values(CODEMODS)) {
  describe(codemod.name, () => {
    for (const c of casesFor(codemod.name)) {
      it(c.id, () => {
        const dir = join(FIXTURES, codemod.name)
        const input = readFileSync(c.input, 'utf8')
        const outputPath = join(dir, `${c.id}.output.${c.ext}`)
        const expected = existsSync(outputPath)
          ? readFileSync(outputPath, 'utf8')
          : input
        const fileName = `${c.id}.${c.ext}`
        const result =
          c.ext === 'md' || c.ext === 'mdx'
            ? transformMarkdown(codemod, input, fileName)
            : transformSource(codemod, input, fileName)
        expect(result.text).toBe(expected)
        const warningsPath = join(dir, `${c.id}.warnings.json`)
        expect(result.warnings).toEqual(
          existsSync(warningsPath)
            ? JSON.parse(readFileSync(warningsPath, 'utf8'))
            : [],
        )
      })
    }
  })
}
