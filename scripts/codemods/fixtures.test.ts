/**
 * Input → output fixtures for every registered codemod:
 *
 *   scripts/codemods/__fixtures__/<codemod>/<case>.input.<ext>
 *   scripts/codemods/__fixtures__/<codemod>/<case>.output.<ext>
 *
 * `.md` fixtures run through the Markdown code-block path. A case with no
 * `.output` file must come through unchanged. An optional
 * `<case>.warnings.json` lists the expected warnings.
 *
 * A codemod that keys on the file name or creates files gets one case per
 * directory, so the input keeps its real name:
 *
 *   __fixtures__/<codemod>/<case>/cms.config.input.ts
 *   __fixtures__/<codemod>/<case>/cms.config.output.ts
 *   __fixtures__/<codemod>/<case>/cms.definition.created.ts
 *
 * Every file the transform creates must match a `<name>.created.<ext>`
 * there, and nothing else may be created.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CODEMODS } from './index'
import { transformMarkdown, transformSource } from './lib/harness'

const FIXTURES = join(import.meta.dirname, '__fixtures__')

interface Case {
  id: string
  dir: string
  /** The input's name without `.input.<ext>`. */
  base: string
  ext: string
  input: string
  /** One case per directory: created files are checked. */
  own: boolean
}

const INPUT = /^(.+)\.input\.(\w+)$/
const CREATED = /^(.+)\.created\.(\w+)$/

function casesIn(dir: string, prefix: string, own: boolean): Array<Case> {
  return readdirSync(dir)
    .map((f) => INPUT.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([file, base, ext]) => ({
      id: prefix + base!,
      dir,
      base: base!,
      ext: ext!,
      input: join(dir, file!),
      own,
    }))
}

function casesFor(name: string): Array<Case> {
  const root = join(FIXTURES, name)
  if (!existsSync(root)) return []
  const nested = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) => casesIn(join(root, e.name), `${e.name}/`, true))
  return [...casesIn(root, '', false), ...nested]
}

it('every registered codemod has fixtures', () => {
  const missing = Object.keys(CODEMODS).filter((n) => !casesFor(n).length)
  expect(missing).toEqual([])
})

it('keeps one case per fixture directory', () => {
  for (const name of Object.keys(CODEMODS)) {
    const perDir = new Map<string, number>()
    for (const c of casesFor(name).filter((c) => c.own)) {
      perDir.set(c.dir, (perDir.get(c.dir) ?? 0) + 1)
    }
    expect(
      [...perDir.values()].every((n) => n === 1),
      name,
    ).toBe(true)
  }
})

for (const codemod of Object.values(CODEMODS)) {
  describe(codemod.name, () => {
    for (const c of casesFor(codemod.name)) {
      it(c.id, () => {
        const input = readFileSync(c.input, 'utf8')
        const outputPath = join(c.dir, `${c.base}.output.${c.ext}`)
        const expected = existsSync(outputPath)
          ? readFileSync(outputPath, 'utf8')
          : input
        const fileName = `${c.base}.${c.ext}`
        const result =
          c.ext === 'md' || c.ext === 'mdx'
            ? { ...transformMarkdown(codemod, input, fileName), created: {} }
            : transformSource(codemod, input, fileName)
        expect(result.text).toBe(expected)
        const warningsPath = join(c.dir, `${c.base}.warnings.json`)
        expect(result.warnings).toEqual(
          existsSync(warningsPath)
            ? JSON.parse(readFileSync(warningsPath, 'utf8'))
            : [],
        )
        const expectedCreated = c.own
          ? Object.fromEntries(
              readdirSync(c.dir)
                .map((f) => CREATED.exec(f))
                .filter((m): m is RegExpExecArray => m !== null)
                .map(([file, name, ext]) => [
                  `${name}.${ext}`,
                  readFileSync(join(c.dir, file!), 'utf8'),
                ]),
            )
          : {}
        expect(result.created).toEqual(expectedCreated)
      })
    }
  })
}
