/**
 * Commands that operate on the configured store: migrate, seed, export,
 * import, backup.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { CoreServer } from '../load'
import type { Io } from '../io'

function display(cwd: string, file: string): string {
  const rel = path.relative(cwd, file)
  return !rel || rel.startsWith('..') ? file : rel
}

export async function migrate(
  core: CoreServer,
  options: { status?: boolean },
  io: Io,
): Promise<void> {
  if (options.status) {
    const s = await core.storageStatus()
    if (s.current === undefined) {
      io.log(`${s.storage}: this adapter does not report a schema version.`)
      return
    }
    const pending = (s.latest ?? 0) - s.current
    io.log(
      `${s.storage}: schema v${s.current} of v${s.latest}` +
        (pending > 0 ? ` (${pending} pending)` : ' (up to date)'),
    )
    return
  }
  const result = await core.migrateStorage()
  io.log(
    result.applied.length
      ? `${result.storage}: applied migration(s) ${result.applied.join(', ')}; now at v${result.current}.`
      : `${result.storage}: already up to date${result.current === undefined ? '' : ` (v${result.current})`}.`,
  )
}

export async function seed(
  core: CoreServer,
  options: { force?: boolean },
  io: Io,
): Promise<void> {
  const result = await core.seedContent({ force: options.force })
  io.log(
    result.skipped
      ? 'Store already has content; nothing seeded (use --force to re-apply the seed).'
      : `Seeded ${result.seeded} document(s).`,
  )
}

export async function exportCommand(
  core: CoreServer,
  options: {
    out?: string
    collections?: Array<string>
    revisions?: boolean
    cwd: string
  },
  io: Io,
): Promise<void> {
  const data = await core.exportContent({
    collections: options.collections,
    revisions: options.revisions,
  })
  const json = `${JSON.stringify(data, null, 2)}\n`
  if (!options.out || options.out === '-') {
    process.stdout.write(json)
    return
  }
  const file = path.resolve(options.cwd, options.out)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, json)
  io.log(
    `Exported ${data.documents.length} document(s)` +
      (data.revisions ? `, ${data.revisions.length} revision(s)` : '') +
      ` to ${display(options.cwd, file)}.`,
  )
}

export async function importCommand(
  core: CoreServer,
  options: {
    file: string
    mode?: 'merge' | 'skip-existing' | 'replace'
    yes?: boolean
    cwd: string
  },
  io: Io,
): Promise<void> {
  if (options.mode === 'replace' && !options.yes) {
    throw new Error(
      '--mode replace deletes documents that are not in the file. Re-run with --yes to confirm.',
    )
  }
  const file = path.resolve(options.cwd, options.file)
  const data = core.parseCmsExport(JSON.parse(readFileSync(file, 'utf8')))
  const r = await core.importContent(data, { mode: options.mode })
  io.log(
    `Imported: ${r.created} created, ${r.updated} updated, ${r.skipped} skipped, ` +
      `${r.deleted} deleted, ${r.revisions} revision(s), ${r.media} media record(s).`,
  )
}

export async function backup(
  core: CoreServer,
  options: { out?: string; cwd: string },
  io: Io,
): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = path.resolve(options.cwd, options.out ?? `backups/${stamp}`)
  const r = await core.backupCms(dir)
  io.log(
    `Backed up to ${display(options.cwd, r.dir)}: ` +
      `${path.basename(r.database)} + ${r.media} media file(s).`,
  )
}
