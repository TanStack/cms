/**
 * Apply a named codemod across the repo's migration surfaces (app/, starters/,
 * examples/ except the `*-before` sources, docs code blocks, `.claude/skills`,
 * and packages' sources and tests), then format the result and run the
 * starter and docs-link checks.
 *
 *   pnpm codemod --list
 *   pnpm codemod <name> [--dry] [--no-format] [--no-verify] [paths...]
 *
 * Paths narrow the run to files or directories (repo-relative or absolute,
 * so the codemod can also be pointed at an app outside this repo; files there
 * are rewritten but not formatted or checked). Code that
 * lives in strings (the CLI `init` template, skill scaffold text) is not
 * parsed; migrate it by hand.
 */
import { spawnSync } from 'node:child_process'
import { extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CODEMODS } from './index'
import { runCodemod } from './lib/harness'

const ROOT = resolve(import.meta.dirname, '../..')

function run(command: string, args: Array<string>): boolean {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' })
  return result.status === 0
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dry: { type: 'boolean', default: false },
      format: { type: 'boolean', default: true },
      verify: { type: 'boolean', default: true },
      list: { type: 'boolean', default: false },
    },
    allowNegative: true,
  })
  const [name, ...paths] = positionals

  if (values.list || !name) {
    const names = Object.values(CODEMODS)
    console.log(
      names.length
        ? names.map((c) => `${c.name}  ${c.description}`).join('\n')
        : 'No codemods registered.',
    )
    if (!values.list) {
      console.log(
        '\nUsage: pnpm codemod <name> [--dry] [--no-format] [--no-verify] [paths...]',
      )
    }
    process.exit(values.list ? 0 : 1)
  }

  const codemod = CODEMODS[name]
  if (!codemod) {
    console.error(
      `Unknown codemod "${name}". Run \`pnpm codemod --list\` to see them.`,
    )
    process.exit(1)
  }

  const { changed, warnings } = await runCodemod(codemod, {
    cwd: ROOT,
    paths,
    dry: values.dry,
  })

  for (const file of changed) {
    console.log(`${values.dry ? 'would change' : 'changed'}  ${file}`)
  }
  for (const w of warnings) console.warn(`warning  ${w}`)
  console.log(
    `\n${codemod.name}: ${changed.length} file(s) ${values.dry ? 'would change' : 'changed'}, ${warnings.length} warning(s).`,
  )
  if (values.dry || !changed.length) return

  // Formatting and the checks are this repo's; an app outside it has its own.
  const inRepo = changed.filter((f) => !f.startsWith('..'))
  let ok = true
  const formattable = inRepo.filter((f) => extname(f) !== '.mdx')
  if (values.format && formattable.length) {
    ok = run('pnpm', ['exec', 'oxfmt', ...formattable]) && ok
  }
  if (values.verify && inRepo.length) {
    ok = run('pnpm', ['exec', 'tsx', 'scripts/verify-starters.ts']) && ok
    ok = run('pnpm', ['exec', 'tsx', 'scripts/verify-links.ts']) && ok
  }
  if (!ok) process.exit(1)
}

await main()
