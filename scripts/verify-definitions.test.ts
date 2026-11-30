import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  findDefinitions,
  scaffoldGenerated,
  verifyDefinition,
} from './verify-definitions'

const FIXTURES = 'scripts/__fixtures__/definitions'
const fixture = (name: string) => `${FIXTURES}/${name}/cms.definition.ts`

describe('verifyDefinition', { timeout: 30_000 }, () => {
  it('passes a clean definition and reports its accessors', () => {
    const result = verifyDefinition(fixture('clean'))
    expect(result.error).toBeUndefined()
    expect(result.violations).toEqual([])
    expect(result.accessors).toEqual({
      adminBasePath: '"/admin"',
      collections: '1 collection(s)',
      pluginRoutes: '0 route(s), 1 admin route(s)',
      routeKeys: '20 key(s)',
    })
  })

  it('passes a definition whose collections import only the definition entry', () => {
    const result = verifyDefinition(fixture('definition-only'))
    expect(result.error).toBeUndefined()
    expect(result.violations).toEqual([])
    expect(result.accessors?.collections).toBe('2 collection(s)')
  })

  const loadStripped = (name: string) => {
    const url = pathToFileURL(resolve(fixture(name))).href
    return spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--no-warnings',
        '--input-type=module',
        '-e',
        `const { definition } = await import(${JSON.stringify(url)})
         process.stdout.write(definition.collections().map((c) => c.name).join())`,
      ],
      { encoding: 'utf8' },
    )
  }

  it('loads that definition with type stripping alone, as Vite config loading does', () => {
    const child = loadStripped('definition-only')
    expect(child.stderr).toBe('')
    expect(child.stdout.trim()).toBe('page,redirect')
  })

  it('reports the core root reached through its workspace source, which type stripping alone cannot load', () => {
    const result = verifyDefinition(fixture('core-root-source'))
    expect(result.error).toBeUndefined()
    expect(result.violations).toHaveLength(1)
    expect(result.violations[0]).toMatchObject({ rule: 'the CMS core root' })
    expect(result.violations[0]?.specifier).toContain('packages/core/src/index')
    expect(result.violations[0]?.importer).toContain(
      `${FIXTURES}/core-root-source/collections.ts`,
    )
    expect(loadStripped('core-root-source').stderr).toContain(
      'ERR_MODULE_NOT_FOUND',
    )
  })

  it.each([
    ['react', 'React', 'react'],
    ['start', 'TanStack Start', '@tanstack/react-start'],
    ['ui-react-root', 'the React UI package root', '@tanstack/cms-ui-react'],
    ['core-root', 'the CMS core root', '@tanstack/cms-core'],
    ['server-file', 'a *.server.* module', 'access.server'],
    ['tsx-file', 'a .tsx/.jsx module', 'hero'],
  ])('reports a definition importing %s', (name, rule, specifier) => {
    const result = verifyDefinition(fixture(name))
    expect(result.error).toBeUndefined()
    expect(result.violations).toHaveLength(1)
    expect(result.violations[0]).toMatchObject({ rule })
    expect(result.violations[0]?.specifier).toContain(specifier)
    expect(result.violations[0]?.importer).toContain(
      `${FIXTURES}/${name}/cms.definition.ts`,
    )
  })

  it('reports a module without a definition export', () => {
    expect(verifyDefinition(fixture('no-export')).violations).toEqual([
      expect.objectContaining({ rule: 'no definition export' }),
    ])
  })
})

describe('verify-definitions CLI', { timeout: 30_000 }, () => {
  const run = (args: Array<string>, env: Record<string, string> = {}) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/verify-definitions.ts', ...args],
      { encoding: 'utf8', env: { ...process.env, ...env } },
    )

  it('reports violations but exits 0 by default', () => {
    const child = run([fixture('react')])
    expect(child.status).toBe(0)
    expect(child.stdout).toContain('imports React: "react"')
    expect(child.stdout).toContain('Report-only')
  })

  it('fails with --strict or CMS_VERIFY_DEFINITIONS_STRICT=1', () => {
    expect(run(['--strict', fixture('react')]).status).toBe(1)
    expect(
      run([fixture('react')], { CMS_VERIFY_DEFINITIONS_STRICT: '1' }).status,
    ).toBe(1)
    expect(run(['--strict', fixture('clean')]).status).toBe(0)
  })
})

describe('scaffoldGenerated', { timeout: 60_000 }, () => {
  it('checks the definitions tanstack-cms init and a code-mode skill write', async () => {
    const generated = await scaffoldGenerated()
    try {
      expect(generated.files.map((g) => g.label)).toEqual([
        'tanstack-cms init',
        'tanstack-cms skill add forms-lead-capture --target code',
      ])
      const results = generated.files.map(({ file }) => verifyDefinition(file))
      for (const result of results) {
        expect(result.error).toBeUndefined()
        expect(result.violations).toEqual([])
      }
      expect(results[0]?.accessors?.collections).toBe('1 collection(s)')
    } finally {
      generated.dispose()
    }
    for (const { file } of generated.files) expect(existsSync(file)).toBe(false)
  })
})

describe('findDefinitions', () => {
  const root = mkdtempSync(join(tmpdir(), 'verify-definitions-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('finds cms.definition.ts under app, starters, and examples only', async () => {
    for (const file of [
      'app/prm/src/cms.definition.ts',
      'starters/blog/src/cms.definition.ts',
      'examples/blog/src/cms.definition.ts',
      'examples/blog/node_modules/x/cms.definition.ts',
      'examples/payload-before/src/cms.definition.ts',
      'packages/core/src/cms.definition.ts',
      'app/prm/src/cms.config.ts',
    ]) {
      mkdirSync(join(root, dirname(file)), { recursive: true })
      writeFileSync(join(root, file), '')
    }
    expect(await findDefinitions(root)).toEqual([
      'app/prm/src/cms.definition.ts',
      'examples/blog/src/cms.definition.ts',
      'starters/blog/src/cms.definition.ts',
    ])
  })
})
