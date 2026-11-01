#!/usr/bin/env tsx
/**
 * PRM standalone CLI (`prm init`, `prm start`, `prm backup`, `prm import`).
 *
 * Every PRM instance lives in its own data directory containing:
 *   prm.json       instance configuration (name, approvalRequired, defaultTheme, ...)
 *   secrets.env    API keys + session HMAC secret (chmod 0600)
 *   cms.db         SQLite database (documents, users, revisions, audit, FTS)
 *   uploads/       media & photo assets
 *   backups/       snapshots created by `prm backup`
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import {
  ensurePrmInstanceInitialized,
  setPrmDataDirForTests,
  updatePrmInstanceSettings,
} from '../src/instance.server'

function parseFlags(args: Array<string>): {
  positional: Array<string>
  flags: Record<string, string | boolean>
} {
  const positional: Array<string> = []
  const flags: Record<string, string | boolean> = {}
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (!arg) continue
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      } else {
        const next = args[i + 1]
        if (next && !next.startsWith('-')) {
          flags[arg.slice(2)] = next
          i += 1
        } else {
          flags[arg.slice(2)] = true
        }
      }
    } else if (arg === '-d' && args[i + 1]) {
      flags.data = args[i + 1]!
      i += 1
    } else {
      positional.push(arg)
    }
  }
  return { positional, flags }
}

function printHelp(): void {
  console.log(
    [
      'Usage: prm <command> [options]',
      '',
      'Commands:',
      '  init [dir] [--name "My PRM"] [--approval] [--demo]',
      '      Initialize a PRM data directory with prm.json, secrets.env, uploads/, and backups/.',
      '  start [--data <dir>] [--port <port>] [--host <host>]',
      '      Start the built PRM server (.output/server/index.mjs) against a data directory.',
      '  backup [--data <dir>] [--out <dir>]',
      '      Create a snapshot backup of cms.db and uploads/ in <dataDir>/backups/.',
      '  import <file> [--data <dir>] [--mode merge|skip-existing|replace]',
      '      Import a JSON export file into the instance database.',
    ].join('\n'),
  )
}

async function runInit(
  positional: Array<string>,
  flags: Record<string, string | boolean>,
): Promise<void> {
  const rawDir =
    (typeof flags.data === 'string' ? flags.data : undefined) ??
    positional[0] ??
    process.env.PRM_DATA_DIR ??
    '.data'
  const targetDir = path.resolve(rawDir)
  setPrmDataDirForTests(targetDir)
  const { settings } = ensurePrmInstanceInitialized()

  const patch: Record<string, unknown> = {}
  if (typeof flags.name === 'string' && flags.name.trim()) {
    patch.name = flags.name.trim()
  }
  if (typeof flags.tagline === 'string') {
    patch.tagline = flags.tagline
  }
  if (flags.approval === true || flags.approval === 'true') {
    patch.approvalRequired = true
  } else if (flags.approval === 'false') {
    patch.approvalRequired = false
  }
  if (typeof flags.port === 'string') {
    patch.port = Number(flags.port) || settings.port
  }

  const finalSettings =
    Object.keys(patch).length > 0
      ? updatePrmInstanceSettings(patch)
      : settings

  if (flags.demo) {
    await import('../src/cms.config')
    const { seedContent } = await import('@tanstack/cms-core/server')
    await seedContent({ force: true })
  }

  console.log(`Initialized PRM data directory at ${targetDir}`)
  console.log(`  Instance name:     ${finalSettings.name}`)
  console.log(`  Approval required: ${finalSettings.approvalRequired}`)
  console.log(`  Config:            ${path.join(targetDir, 'prm.json')}`)
  console.log(`  Secrets:           ${path.join(targetDir, 'secrets.env')}`)
}

async function runBackup(
  flags: Record<string, string | boolean>,
): Promise<void> {
  const rawDir =
    (typeof flags.data === 'string' ? flags.data : undefined) ??
    process.env.PRM_DATA_DIR ??
    '.data'
  const dataDir = path.resolve(rawDir)
  setPrmDataDirForTests(dataDir)
  await import('../src/cms.config')
  const { createBackup } = await import('@tanstack/cms-core/server')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outDir =
    typeof flags.out === 'string'
      ? path.resolve(flags.out)
      : path.join(dataDir, 'backups', `backup-${stamp}`)
  const manifest = await createBackup({ outDir })
  console.log(
    `Backup created at ${manifest.outDir} (${manifest.documentCount} documents, ${manifest.mediaCount} media files)`,
  )
}

async function runImport(
  positional: Array<string>,
  flags: Record<string, string | boolean>,
): Promise<void> {
  const file = positional[0]
  if (!file) {
    throw new Error('prm import requires a path to a JSON export file.')
  }
  const rawDir =
    (typeof flags.data === 'string' ? flags.data : undefined) ??
    process.env.PRM_DATA_DIR ??
    '.data'
  const dataDir = path.resolve(rawDir)
  setPrmDataDirForTests(dataDir)
  await import('../src/cms.config')
  const { importContent } = await import('@tanstack/cms-core/server')
  const bundle = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
  const mode =
    flags.mode === 'replace' || flags.mode === 'skip-existing'
      ? flags.mode
      : 'merge'
  const res = await importContent(bundle, { mode })
  console.log(
    `Imported into ${dataDir}: ${res.written} written, ${res.skipped} skipped, ${res.deleted} deleted.`,
  )
}

async function runStart(
  flags: Record<string, string | boolean>,
): Promise<void> {
  const rawDir =
    (typeof flags.data === 'string' ? flags.data : undefined) ??
    process.env.PRM_DATA_DIR ??
    '.data'
  const dataDir = path.resolve(rawDir)
  setPrmDataDirForTests(dataDir)
  const { settings } = ensurePrmInstanceInitialized()
  const port =
    typeof flags.port === 'string' ? flags.port : String(settings.port)
  const host =
    typeof flags.host === 'string' ? flags.host : settings.host

  const serverEntry = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    '..',
    '.output/server/index.mjs',
  )
  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      `Built server not found at ${serverEntry}. Run "pnpm --filter prm build" first.`,
    )
  }

  const child = spawn(process.execPath, [serverEntry], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PRM_DATA_DIR: dataDir,
      CMS_DATA_DIR: dataDir,
      PORT: port,
      HOST: host,
    },
  })
  await new Promise<void>((resolve, reject) => {
    child.on('exit', (code) => {
      if (code === 0 || code === null) resolve()
      else reject(new Error(`Server exited with code ${code}`))
    })
  })
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)
  const { positional, flags } = parseFlags(rest)
  if (!command || command === 'help' || flags.help || flags.h) {
    printHelp()
    return
  }
  switch (command) {
    case 'init':
      await runInit(positional, flags)
      break
    case 'backup':
      await runBackup(flags)
      break
    case 'import':
      await runImport(positional, flags)
      break
    case 'start':
      await runStart(flags)
      break
    default:
      throw new Error(`Unknown command "${command}". Run "prm --help".`)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
