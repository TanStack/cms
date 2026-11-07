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

/**
 * `migrate` applies storage **schema** migrations only (D14 naming). Per-
 * collection **content** migrations are a separate command, `migrate-content`.
 */
export async function migrate(
  core: CoreServer,
  options: { status?: boolean; dryRun?: boolean },
  io: Io,
): Promise<void> {
  if (options.status) {
    const s = await core.storageStatus()
    if (s.current === undefined) {
      io.log(`${s.storage}: this adapter does not report a schema version.`)
    } else {
      const pending = (s.latest ?? 0) - s.current
      io.log(
        `${s.storage}: schema v${s.current} of v${s.latest}` +
          (pending > 0 ? ` (${pending} pending)` : ' (up to date)'),
      )
    }
    return
  }
  if (!options.dryRun) {
    const result = await core.migrateStorage()
    io.log(
      result.applied.length
        ? `${result.storage}: applied migration(s) ${result.applied.join(', ')}; now at v${result.current}.`
        : `${result.storage}: already up to date${result.current === undefined ? '' : ` (v${result.current})`}.`,
    )
  }
}

/**
 * `migrate-content` applies per-collection content migrations (document shape
 * upgrades), separately from the storage schema (`migrate`).
 */
export async function migrateContentCommand(
  core: CoreServer,
  options: { status?: boolean; dryRun?: boolean; collections?: Array<string> },
  io: Io,
): Promise<void> {
  if (options.status) {
    for (const c of await core.contentMigrationStatus()) {
      io.log(
        `${c.collection}: content v${c.current} of v${c.latest}` +
          (c.stale === null
            ? ' (apply storage migrations first)'
            : c.stale > 0
              ? ` (${c.stale} document(s) to migrate)`
              : ' (up to date)'),
      )
      for (const m of c.pending) {
        io.log(`  v${m.version}${m.description ? ` ${m.description}` : ''}`)
      }
    }
    return
  }
  const content = await core.migrateContent({
    dryRun: options.dryRun,
    collections: options.collections,
  })
  for (const c of content) {
    const counts = `${c.documents} document(s), ${c.pending} pending change(s)`
    io.log(
      options.dryRun
        ? `${c.collection}: would migrate ${counts} to content v${c.to} (dry run, nothing written).`
        : `${c.collection}: migrated ${counts}; now at content v${c.to}.`,
    )
  }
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
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
  const data = core.parseCmsExport(raw)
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
