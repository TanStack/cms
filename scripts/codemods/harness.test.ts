import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Node, SyntaxKind } from 'ts-morph'
import {
  applyEdits,
  runCodemod,
  transformMarkdown,
  transformSource,
} from './lib/harness'
import type { Codemod } from './lib/harness'

/** Renames calls to `oldApi(` → `newApi(`; warns on bare references. */
const renameCall: Codemod = {
  name: 'rename-call',
  description: 'test codemod',
  mightApply: (text) => text.includes('oldApi'),
  transform(file, ctx) {
    const edits: Array<{ start: number; end: number; text: string }> = []
    file.forEachDescendant((node) => {
      if (!Node.isIdentifier(node) || node.getText() !== 'oldApi') return
      const parent = node.getParent()
      if (Node.isCallExpression(parent) && parent.getExpression() === node) {
        edits.push({
          start: node.getStart(),
          end: node.getEnd(),
          text: 'newApi',
        })
      } else if (!Node.isImportSpecifier(parent)) {
        ctx.warn('bare reference to oldApi', node)
      }
    })
    applyEdits(file, edits)
  },
}

const temps: Array<string> = []
afterEach(() => {
  for (const dir of temps.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'codemod-harness-'))
  temps.push(dir)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  return dir
}

describe('transformSource', () => {
  it('applies edits and reports warnings with positions', () => {
    const { text, warnings } = transformSource(
      renameCall,
      "import { oldApi } from 'x'\noldApi(1)\nconst f = oldApi\n",
      'a.ts',
    )
    expect(text).toBe(
      "import { oldApi } from 'x'\nnewApi(1)\nconst f = oldApi\n",
    )
    expect(warnings).toEqual(['a.ts:3:11: bare reference to oldApi'])
  })

  it('skips files the pre-filter rejects', () => {
    expect(transformSource(renameCall, 'other()\n').text).toBe('other()\n')
  })
})

describe('applyEdits', () => {
  it('rejects overlapping edits', () => {
    const overlapping: Codemod = {
      name: 'overlap',
      description: '',
      transform: (file) =>
        applyEdits(file, [
          { start: 0, end: 4, text: 'a' },
          { start: 2, end: 6, text: 'b' },
        ]),
    }
    expect(() => transformSource(overlapping, 'abcdefgh')).toThrow(
      /Overlapping/,
    )
  })
})

describe('transformMarkdown', () => {
  it('rewrites ts/tsx/js code blocks and leaves the rest alone', () => {
    const md = [
      '# Title',
      '',
      '```ts',
      'oldApi()',
      '```',
      '',
      '```bash',
      'oldApi()',
      '```',
      '',
      '- item',
      '',
      '  ```tsx title="x.tsx"',
      '  if (x) {',
      '    oldApi()',
      '  }',
      '  ```',
      '',
    ].join('\n')
    const { text } = transformMarkdown(renameCall, md, 'doc.md')
    expect(text).toBe(
      md
        .replace('```ts\noldApi()', '```ts\nnewApi()')
        .replace('    oldApi()', '    newApi()'),
    )
  })

  it('reports warnings at the Markdown line', () => {
    const md = 'Intro\n\n```ts\nconst f = oldApi\n```\n'
    expect(transformMarkdown(renameCall, md, 'doc.md').warnings).toEqual([
      'doc.md:4:11: bare reference to oldApi',
    ])
  })
})

describe('runCodemod', () => {
  const files = {
    'app/a/src/x.ts': 'oldApi()\n',
    'docs/page.md': '```ts\noldApi()\n```\n',
    'examples/blog-before/src/x.ts': 'oldApi()\n',
    'examples/blog/node_modules/dep/index.js': 'oldApi()\n',
    'starters/s/src/untouched.ts': 'other()\n',
  }

  it('reports changes without writing in dry mode', async () => {
    const cwd = repo(files)
    const result = await runCodemod(renameCall, { cwd, dry: true })
    expect(result.changed).toEqual(['app/a/src/x.ts', 'docs/page.md'])
    expect(readFileSync(join(cwd, 'app/a/src/x.ts'), 'utf8')).toBe('oldApi()\n')
  })

  it('writes changes, skipping *-before examples and node_modules', async () => {
    const cwd = repo(files)
    await runCodemod(renameCall, { cwd })
    expect(readFileSync(join(cwd, 'app/a/src/x.ts'), 'utf8')).toBe('newApi()\n')
    expect(readFileSync(join(cwd, 'docs/page.md'), 'utf8')).toBe(
      '```ts\nnewApi()\n```\n',
    )
    expect(
      readFileSync(join(cwd, 'examples/blog-before/src/x.ts'), 'utf8'),
    ).toBe('oldApi()\n')
    expect(
      readFileSync(
        join(cwd, 'examples/blog/node_modules/dep/index.js'),
        'utf8',
      ),
    ).toBe('oldApi()\n')
  })

  it('narrows to the given paths', async () => {
    const cwd = repo(files)
    const result = await runCodemod(renameCall, {
      cwd,
      paths: ['docs'],
      dry: true,
    })
    expect(result.changed).toEqual(['docs/page.md'])
  })

  const createSibling: Codemod = {
    name: 'create-sibling',
    description: '',
    mightApply: (text) => text.includes('sibling'),
    transform(file, ctx) {
      ctx.createFile(
        join(dirname(file.getFilePath()), 'sibling.ts'),
        'export const sibling = 1\n',
      )
    },
  }

  it('writes files a transform creates, and never overwrites one', async () => {
    const cwd = repo({
      'app/a/src/main.ts': '// sibling\n',
      'app/b/src/main.ts': '// sibling\n',
      'app/b/src/sibling.ts': 'keep\n',
    })
    const dry = await runCodemod(createSibling, { cwd, dry: true })
    expect(dry.changed).toEqual(['app/a/src/sibling.ts'])
    expect(dry.warnings).toEqual([
      'app/b/src/main.ts: app/b/src/sibling.ts already exists; not overwritten',
    ])
    await runCodemod(createSibling, { cwd })
    expect(readFileSync(join(cwd, 'app/a/src/sibling.ts'), 'utf8')).toBe(
      'export const sibling = 1\n',
    )
    expect(readFileSync(join(cwd, 'app/b/src/sibling.ts'), 'utf8')).toBe(
      'keep\n',
    )
  })

  it('returns created files from transformSource, relative to the input', () => {
    expect(
      transformSource(createSibling, '// sibling\n', 'main.ts').created,
    ).toEqual({ 'sibling.ts': 'export const sibling = 1\n' })
  })

  it('writes files a transform reaches through an import', async () => {
    const followImport: Codemod = {
      name: 'follow-import',
      description: '',
      mightApply: (text) => text.includes('use('),
      transform(file) {
        for (const call of file.getDescendantsOfKind(
          SyntaxKind.CallExpression,
        )) {
          const arg = call.getArguments()[0]
          if (!arg || !Node.isIdentifier(arg)) continue
          for (const def of arg.getDefinitionNodes()) {
            if (Node.isVariableDeclaration(def)) def.setInitializer('2')
          }
        }
      },
    }
    const cwd = repo({
      'app/a/src/main.ts': "import { value } from './value'\nuse(value)\n",
      'app/a/src/value.ts': 'export const value = 1\n',
    })
    const result = await runCodemod(followImport, { cwd })
    expect(result.changed).toEqual(['app/a/src/value.ts'])
    expect(readFileSync(join(cwd, 'app/a/src/value.ts'), 'utf8')).toBe(
      'export const value = 2\n',
    )
  })
})
