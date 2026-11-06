/**
 * The light-definition load test. Finds every `cms.definition.ts` under
 * `app/*`, `starters/*`, and `examples/*` and imports each in a plain Node
 * process (TypeScript via `tsx`, no Vite, no React) behind a resolve hook
 * that fails on `react`, `react-dom`, any `.tsx`/`.jsx`,
 * `@tanstack/react-start`, `@tanstack/react-router`, the
 * `@tanstack/cms-ui-react` root, the `@tanstack/cms-core` root (by name or by
 * its workspace source), `@tanstack/cms-core/server`, and `*.server.*` files
 * (see `lib/definition-guard.mjs`). Then it checks that the accessors
 * (`adminBasePath()`, `collections()`, `pluginRoutes()`, `routeKeys()`)
 * return values. It also scaffolds what the generators write — the
 * `tanstack-cms init` template and a code-mode Integration Skill — and checks
 * those definitions the same way. (The migration skills' generated apps are
 * the `examples/*-after` apps, which the glob already covers.)
 *
 *   pnpm test:definitions                      CI: exit 1 on any violation
 *   tsx scripts/verify-definitions.ts          report only: print, exit 0
 *   tsx scripts/verify-definitions.ts --strict exit 1 on any violation
 *   CMS_VERIFY_DEFINITIONS_STRICT=1 pnpm …     same as --strict
 *   pnpm test:definitions path/to/cms.definition.ts …   check these files only
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { glob } from 'tinyglobby'
import { IGNORE } from './lib/workspace-files'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const LOADER = fileURLToPath(
  new URL('./lib/load-definition.mjs', import.meta.url),
)

export const DEFINITION_GLOBS = [
  '{app,starters,examples}/*/**/cms.definition.{ts,mts,js,mjs}',
]

export interface DefinitionViolation {
  rule: string
  specifier?: string
  importer?: string
  detail?: string
}

export interface DefinitionResult {
  file: string
  violations: Array<DefinitionViolation>
  /** What each accessor returned, summarized, when the definition loaded. */
  accessors?: Record<string, string>
  /** A load failure that isn't a forbidden import (syntax, missing module, …). */
  error?: string
}

/** Repo-relative paths of every `cms.definition.ts`, sorted. */
export async function findDefinitions(cwd = ROOT): Promise<Array<string>> {
  const files = await glob(DEFINITION_GLOBS, { cwd, ignore: IGNORE })
  return files.sort()
}

/**
 * The scratch app lives under `packages/cli` so `@tanstack/cms-core` resolves
 * from the generated files the way it does in a real app.
 */
const SCRATCH_PARENT = join(ROOT, 'packages/cli')

export interface GeneratedDefinitions {
  /** Label → repo-relative path of the generated `cms.definition.ts`. */
  files: Array<{ label: string; file: string }>
  dispose: () => void
}

/** Run the generators into scratch apps and return their definitions. */
export async function scaffoldGenerated(): Promise<GeneratedDefinitions> {
  const { init } = await import('../packages/cli/src/commands/init')
  const { applySkillToCode } = await import('../packages/cms-skills/src/index')
  const scratch = mkdtempSync(join(SCRATCH_PARENT, '.verify-definitions-'))
  const quiet = { log: () => {}, error: () => {} }
  const app = (name: string) => {
    const dir = join(scratch, name)
    mkdirSync(join(dir, 'src'), { recursive: true })
    return dir
  }
  const initApp = app('init')
  init({ dir: initApp }, quiet)
  const skillApp = app('skill')
  await applySkillToCode('forms-lead-capture', skillApp)
  const file = (dir: string) =>
    relative(ROOT, join(dir, 'src/cms.definition.ts'))
  return {
    files: [
      { label: 'tanstack-cms init', file: file(initApp) },
      {
        label: 'tanstack-cms skill add forms-lead-capture --target code',
        file: file(skillApp),
      },
    ],
    dispose: () => rmSync(scratch, { recursive: true, force: true }),
  }
}

/** Load one definition in its own Node process and report what it broke. */
export function verifyDefinition(file: string, cwd = ROOT): DefinitionResult {
  const absolute = resolve(cwd, file)
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', LOADER, absolute],
    { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
  )
  const line = child.stdout?.trim().split('\n').at(-1)
  if (child.status === 0 && line) {
    try {
      return { ...(JSON.parse(line) as DefinitionResult), file }
    } catch {
      // Fall through: the definition printed to stdout.
    }
  }
  return {
    file,
    violations: [],
    error:
      child.error?.message ??
      (child.stderr?.trim() || `exited with ${child.status}`),
  }
}

function failed(result: DefinitionResult): boolean {
  return result.violations.length > 0 || result.error !== undefined
}

function report(result: DefinitionResult, cwd: string): string {
  const lines = [`${failed(result) ? '✗' : '✓'} ${result.file}`]
  for (const v of result.violations) {
    if (v.specifier) {
      const from = v.importer?.startsWith('file:')
        ? relative(cwd, fileURLToPath(v.importer))
        : (v.importer ?? '?')
      lines.push(`    imports ${v.rule}: "${v.specifier}" from ${from}`)
    } else {
      lines.push(`    ${v.rule}: ${v.detail}`)
    }
  }
  if (result.error) lines.push(`    failed to load: ${result.error}`)
  if (!failed(result) && result.accessors) {
    lines.push(
      `    ${Object.entries(result.accessors)
        .map(([k, v]) => `${k}() → ${v}`)
        .join('; ')}`,
    )
  }
  return lines.join('\n')
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const strict =
    args.includes('--strict') ||
    ['1', 'true'].includes(process.env.CMS_VERIFY_DEFINITIONS_STRICT ?? '')
  const explicit = args.filter((a) => !a.startsWith('--'))
  const files = explicit.length ? explicit : await findDefinitions()
  if (!files.length) {
    console.log('No cms.definition.ts files found.')
    return
  }
  const results = files.map((file) => verifyDefinition(file))
  if (!explicit.length) {
    const generated = await scaffoldGenerated()
    try {
      for (const { label, file } of generated.files) {
        results.push({ ...verifyDefinition(file), file: `${label} → ${file}` })
      }
    } finally {
      generated.dispose()
    }
  }
  for (const result of results) console.log(report(result, ROOT))
  const bad = results.filter(failed)
  console.log(
    `\n${results.length - bad.length}/${results.length} definition(s) load cleanly in plain Node.`,
  )
  if (!bad.length) return
  if (strict) {
    console.error(
      'A cms.definition.ts must import only `@tanstack/cms-core/definition` ' +
        'and pure collection modules. Move server-bound code to the runtime ' +
        'config (`defineCms(definition, runtime)`).',
    )
    process.exit(1)
  }
  console.log(
    'Report-only: not failing. Pass --strict (or CMS_VERIFY_DEFINITIONS_STRICT=1) to make violations fail.',
  )
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await main()
}
