/**
 * `@tanstack/cms-cli` — the `tanstack-cms` command.
 *
 * ```sh
 * npx tanstack-cms init
 * npx tanstack-cms migrate [--status] [--dry-run]
 * npx tanstack-cms migrate-content [--status] [--dry-run] [--collections post]
 * npx tanstack-cms seed [--force]
 * npx tanstack-cms export [--out content.json] [--collections post,page] [--revisions]
 * npx tanstack-cms import content.json [--mode merge|skip-existing|replace] [--yes]
 * npx tanstack-cms backup [--out backups/today]
 * ```
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { init } from './commands/init'
import {
  backup,
  exportCommand,
  importCommand,
  migrate,
  migrateContentCommand,
  seed,
} from './commands/data'
import { migrateWpCommand, skillCommand } from './commands/wp'
import { atprotoCommand } from './commands/atproto'
import { consoleIo } from './io'
import { loadCms } from './load'
import type { Io } from './io'

export {
  init,
  installCommand,
  patchRouter,
  patchViteConfig,
} from './commands/init'
export { migrateWpCommand, skillCommand } from './commands/wp'
export { atprotoCommand } from './commands/atproto'
export { findConfig, loadCms } from './load'
export type { Io } from './io'

const HELP = `tanstack-cms <command> [options]

Commands:
  init                     Add TanStack CMS to this TanStack Start app (--dir <app>, --force to overwrite cms.definition.ts and cms.config.ts)
  migrate                  Apply storage schema migrations (--status, --dry-run)
  migrate-content          Apply per-collection content migrations (--status, --dry-run, --collections)
  migrate-wp               Evacuate a WordPress site via live REST API (--url) or WXR archive (--wxr, --uploads, --target code|base, --install-skills)
  skill                    List or install TanStack CMS Integration Skills (skill list, skill add <id>)
  atproto                  AT Protocol (Bluesky) connector: connect, pull (--handle/--did), publish <collection> <id>, sync
  seed                     Write defineCms({ seed }) documents (--force to re-apply)
  export                   Export content as JSON (--out, --collections, --revisions)
  import <file>            Import a JSON export (--mode merge|skip-existing|replace, --yes). Enters the review path as the \`import\` action: the document state strategy decides landing state, with actor attribution and an audit entry. Hooks are skipped; reference checks become a post-import integrity report; engine invariants (locator uniqueness, required system fields) are enforced while content validation is reported, not gating.
  backup                   Snapshot the database and media files (--out <dir>)

Options:
  --config <path>          CMS config file (default: src/cms.config.ts)
  --cwd <dir>              Run as if started in <dir>
  -h, --help               Show help
  -v, --version            Show version`

const IMPORT_MODES = ['merge', 'skip-existing', 'replace'] as const

function version(): string {
  const pkg = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { version: string }
  return pkg.version
}

/** Run the CLI. Returns the process exit code. */
export async function main(
  argv: Array<string>,
  io: Io = consoleIo,
): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        config: { type: 'string' },
        cwd: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
        force: { type: 'boolean' },
        status: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        out: { type: 'string', short: 'o' },
        collections: { type: 'string' },
        revisions: { type: 'boolean' },
        mode: { type: 'string' },
        yes: { type: 'boolean', short: 'y' },
        dir: { type: 'string' },
        url: { type: 'string' },
        wxr: { type: 'string' },
        uploads: { type: 'string' },
        target: { type: 'string' },
        'install-skills': { type: 'boolean' },
        handle: { type: 'string' },
        did: { type: 'string' },
        collection: { type: 'string' },
        since: { type: 'string' },
        max: { type: 'string' },
      },
    })
  } catch (e) {
    io.error(e instanceof Error ? e.message : String(e))
    io.error(HELP)
    return 2
  }
  const { values, positionals } = parsed
  const [command, ...rest] = positionals
  if (values.version) {
    io.log(version())
    return 0
  }
  if (values.help || !command) {
    io.log(HELP)
    return command || values.help ? 0 : 2
  }
  const cwd = path.resolve(values.cwd ?? process.cwd())

  if (command === 'init') {
    const initResult = init({ dir: values.dir ?? cwd, force: values.force }, io)
    // Fail loudly (D13): a Vite patch that couldn't fire is a hard blocker.
    return initResult.blocked.length ? 1 : 0
  }

  if (command === 'migrate-wp') {
    return migrateWpCommand(
      {
        url: values.url,
        wxr: values.wxr,
        uploads: values.uploads,
        out: values.out,
        target: values.target as 'code' | 'base' | undefined,
        installSkills: values['install-skills'],
        cwd,
      },
      io,
    )
  }

  if (command === 'skill') {
    return skillCommand(
      {
        subcommand: rest[0],
        skillId: rest[1],
        target: values.target as 'code' | 'base' | undefined,
        out: values.out,
        cwd,
      },
      io,
    )
  }

  if (command === 'atproto') {
    const max = values.max ? Number(values.max) : undefined
    if (max !== undefined && !Number.isFinite(max)) {
      io.error('--max must be a number')
      return 2
    }
    return atprotoCommand(
      {
        subcommand: rest[0],
        args: rest.slice(1),
        handle: values.handle,
        did: values.did,
        collection: values.collection,
        mode: values.mode as 'repo' | 'feed' | undefined,
        since: values.since,
        ...(max !== undefined ? { max } : {}),
        out: values.out,
        config: values.config,
        cwd,
      },
      io,
    )
  }

  const known = [
    'migrate',
    'migrate-content',
    'seed',
    'export',
    'import',
    'backup',
  ]
  if (!known.includes(command)) {
    io.error(`Unknown command: ${command}\n\n${HELP}`)
    return 2
  }
  if (command === 'import' && !rest[0]) {
    io.error('Usage: tanstack-cms import <file> [--mode …] [--yes]')
    return 2
  }
  if (
    values.mode !== undefined &&
    !(IMPORT_MODES as ReadonlyArray<string>).includes(values.mode)
  ) {
    io.error(`--mode must be one of ${IMPORT_MODES.join(', ')}`)
    return 2
  }

  let core
  try {
    core = (await loadCms(cwd, values.config)).core
  } catch (e) {
    io.error(e instanceof Error ? e.message : String(e))
    return 1
  }
  try {
    switch (command) {
      case 'migrate':
        await migrate(
          core,
          { status: values.status, dryRun: values['dry-run'] },
          io,
        )
        break
      case 'migrate-content':
        await migrateContentCommand(
          core,
          {
            status: values.status,
            dryRun: values['dry-run'],
            collections: values.collections?.split(',').map((c) => c.trim()),
          },
          io,
        )
        break
      case 'seed':
        await seed(core, { force: values.force }, io)
        break
      case 'export':
        await exportCommand(
          core,
          {
            out: values.out,
            collections: values.collections
              ?.split(',')
              .map((c) => c.trim())
              .filter(Boolean),
            revisions: values.revisions,
            cwd,
          },
          io,
        )
        break
      case 'import':
        await importCommand(
          core,
          {
            file: rest[0] as string,
            mode: values.mode as (typeof IMPORT_MODES)[number] | undefined,
            yes: values.yes,
            cwd,
          },
          io,
        )
        break
      case 'backup':
        await backup(core, { out: values.out, cwd }, io)
        break
    }
    return 0
  } catch (e) {
    io.error(e instanceof Error ? e.message : String(e))
    return 1
  } finally {
    await core.closeStore()
  }
}
