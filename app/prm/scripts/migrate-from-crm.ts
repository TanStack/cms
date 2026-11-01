#!/usr/bin/env tsx
/**
 * Migrate Jack Herrington's existing CRM database (`cms.db`) + `.env.local` +
 * optional `src/seed.private.ts` into a standalone PRM instance directory at
 * `~/prm-data/jack-herrington` ("Jack Herrington's PRM").
 *
 * Usage:
 *   tsx scripts/migrate-from-crm.ts --from /path/to/old/.data --to ~/prm-data/jack-herrington [--dry-run]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  ensurePrmInstanceInitialized,
  setPrmDataDirForTests,
  updatePrmInstanceSettings,
} from '../src/instance.server'

function expandHome(p: string): string {
  if (p.startsWith('~/')) {
    return path.join(os.homedir(), p.slice(2))
  }
  return path.resolve(p)
}

function parseArgs(argv: Array<string>): {
  fromDir: string
  toDir: string
  envFile?: string
  dryRun: boolean
} {
  let fromDir = '/tmp/jack-crm-backup/data'
  if (!fs.existsSync(path.join(fromDir, 'cms.db'))) {
    fromDir = path.resolve(process.cwd(), '.data')
  }
  let toDir = path.join(os.homedir(), 'prm-data', 'jack-herrington')
  let envFile: string | undefined
  let dryRun = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg) continue
    if (arg === '--from' && argv[i + 1]) {
      fromDir = expandHome(argv[i + 1]!)
      i += 1
    } else if (arg === '--to' && argv[i + 1]) {
      toDir = expandHome(argv[i + 1]!)
      i += 1
    } else if (arg === '--env' && argv[i + 1]) {
      envFile = expandHome(argv[i + 1]!)
      i += 1
    } else if (arg === '--dry-run') {
      dryRun = true
    }
  }
  return { fromDir, toDir, envFile, dryRun }
}

interface RawDocRow {
  collection: string
  id: string
  doc: string
}

async function main(): Promise<void> {
  const { fromDir, toDir, envFile, dryRun } = parseArgs(
    process.argv.slice(2),
  )
  const sourceDbPath = path.join(fromDir, 'cms.db')
  if (!fs.existsSync(sourceDbPath)) {
    throw new Error(`Source SQLite database not found at ${sourceDbPath}`)
  }

  const srcDb = new DatabaseSync(sourceDbPath, { open: true })
  const rows = srcDb
    .prepare('SELECT collection, id, doc FROM documents')
    .all() as unknown as Array<RawDocRow>

  const byCol: Record<string, Record<string, Record<string, unknown>>> = {}
  for (const row of rows) {
    byCol[row.collection] ??= {}
    byCol[row.collection]![row.id] = JSON.parse(row.doc) as Record<
      string,
      unknown
    >
  }
  srcDb.close()

  // Also check if `src/seed.private.ts` exists to fill any missing documents
  const privateSeedCandidates = [
    path.resolve(process.cwd(), 'src/seed.private.ts'),
    '/tmp/jack-crm-backup/seed.private.ts',
  ]
  for (const candidate of privateSeedCandidates) {
    if (fs.existsSync(candidate)) {
      try {
        const mod = (await import(candidate)) as {
          privateSeed?: {
            documents?: Record<string, Record<string, Record<string, unknown>>>
          }
        }
        const docs = mod.privateSeed?.documents ?? {}
        for (const [col, map] of Object.entries(docs)) {
          byCol[col] ??= {}
          for (const [id, doc] of Object.entries(map)) {
            if (!byCol[col]![id]) {
              byCol[col]![id] = doc
            }
          }
        }
      } catch {
        // ignore if dynamic import fails
      }
      break
    }
  }

  const orgs = byCol.organisation ?? {}
  const oldEvents = byCol.event ?? {}
  const oldTalks = byCol.talk ?? {}
  const oldPeople = byCol.person ?? {}
  const oldInteractions = byCol.interaction ?? {}
  const oldSources = byCol.personSource ?? {}

  const newGroups: Record<string, Record<string, unknown>> = {
    tanstack: {
      name: 'TanStack',
      kind: 'group',
      description: 'TanStack maintainers, contributors, and core community.',
      color: 'sea',
      published: true,
    },
    creators: {
      name: 'Creators',
      kind: 'group',
      description: 'Educators, YouTubers, workshop instructors, and writers.',
      color: 'plum',
      published: true,
    },
    founders: {
      name: 'Founders',
      kind: 'group',
      description: 'Devtools, AI, and infrastructure founders.',
      color: 'leaf',
      published: true,
    },
    influencers: {
      name: 'Influencers',
      kind: 'group',
      description: 'Developer advocates and community voices.',
      color: 'sun',
      published: true,
    },
  }

  for (const [evId, ev] of Object.entries(oldEvents)) {
    const startsAtRaw = typeof ev.startsAt === 'string' ? ev.startsAt : '2026-11-16'
    const startsAt = startsAtRaw.includes('T')
      ? startsAtRaw
      : `${startsAtRaw}T09:00:00Z`
    const endsAt =
      evId === 'ai-coding-summit-2026'
        ? '2026-11-17T18:00:00Z'
        : undefined
    newGroups[evId] = {
      name: String(ev.name ?? evId),
      kind: 'event',
      description:
        evId === 'ai-coding-summit-2026'
          ? 'AI Coding Summit NYC 2026 — speakers, panelists, and target conversations.'
          : undefined,
      color: 'sea',
      startsAt,
      ...(endsAt ? { endsAt } : {}),
      ...(ev.location ? { location: ev.location } : {}),
      ...(ev.url ? { url: ev.url } : {}),
      published: true,
    }
  }

  const newEventRoles: Record<string, Record<string, unknown>> = {}
  const talksBySpeaker = new Map<
    string,
    Array<{ id: string; doc: Record<string, unknown> }>
  >()
  for (const [talkId, tk] of Object.entries(oldTalks)) {
    const speaker = String(tk.speaker ?? '')
    if (!speaker) continue
    const list = talksBySpeaker.get(speaker) ?? []
    list.push({ id: talkId, doc: tk })
    talksBySpeaker.set(speaker, list)
  }

  const newPeople: Record<string, Record<string, unknown>> = {}
  for (const [pid, p] of Object.entries(oldPeople)) {
    const tags = Array.isArray(p.tags) ? p.tags.map(String) : []
    const tier = typeof p.tier === 'string' ? p.tier : 'unranked'
    const groups = new Set<string>(
      Array.isArray(p.groups) ? p.groups.map(String) : [],
    )
    if (
      tags.includes('summit-2026') ||
      talksBySpeaker.has(pid) ||
      tier.startsWith('tier-')
    ) {
      groups.add('ai-coding-summit-2026')
    }

    const roleStr = String(p.role ?? '').toLowerCase()
    const headlineStr = String(p.headline ?? '').toLowerCase()
    if (
      roleStr.includes('founder') ||
      roleStr.includes('ceo') ||
      roleStr.includes('cto') ||
      headlineStr.includes('founder')
    ) {
      groups.add('founders')
    }
    if (
      headlineStr.includes('tanstack') ||
      pid === 'tanner-linsley' ||
      pid === 'kent-c-dodds'
    ) {
      groups.add('tanstack')
    }
    if (
      headlineStr.includes('educator') ||
      headlineStr.includes('creator') ||
      headlineStr.includes('youtube') ||
      headlineStr.includes('workshop') ||
      pid === 'kent-c-dodds' ||
      pid === 'cory-house'
    ) {
      groups.add('creators')
    }

    const priority =
      tier === 'tier-1'
        ? 'high'
        : tier === 'tier-2'
          ? 'medium'
          : tier === 'tier-3'
            ? 'low'
            : 'unranked'

    const speakerTalks = talksBySpeaker.get(pid) ?? []
    if (speakerTalks.length > 0) {
      for (const { doc: tk } of speakerTalks) {
        const evId = String(tk.event ?? 'ai-coding-summit-2026')
        groups.add(evId)
        const roleId = `role-${evId}-${pid}`
        newEventRoles[roleId] = {
          person: pid,
          group: evId,
          role: tags.includes('co-panelist') ? 'panel' : 'speaker',
          title: String(tk.title ?? ''),
          ...(tk.hook ? { hook: String(tk.hook) } : {}),
          priority,
          published: true,
        }
      }
    } else if (groups.has('ai-coding-summit-2026')) {
      const roleId = `role-ai-coding-summit-2026-${pid}`
      newEventRoles[roleId] = {
        person: pid,
        group: 'ai-coding-summit-2026',
        role: tags.includes('co-panelist') ? 'panel' : 'speaker',
        priority,
        published: true,
      }
    }

    newPeople[pid] = {
      ...p,
      groups: [...groups],
      published: true,
    }
  }

  const newInteractions: Record<string, Record<string, unknown>> = {}
  const peopleWithInteractions = new Set<string>()
  for (const [intId, it] of Object.entries(oldInteractions)) {
    const personId = String(it.person ?? '')
    if (personId) peopleWithInteractions.add(personId)
    newInteractions[intId] = {
      ...it,
      ...(it.event && !it.group ? { group: it.event } : {}),
      loggedBy:
        typeof it.loggedBy === 'string' && it.loggedBy
          ? it.loggedBy
          : 'Jack Herrington',
      published: true,
    }
  }

  for (const [pid, p] of Object.entries(oldPeople)) {
    const tags = Array.isArray(p.tags) ? p.tags.map(String) : []
    if (tags.includes('already-met') && !peopleWithInteractions.has(pid)) {
      const intId = `int-${pid}-already-met`
      newInteractions[intId] = {
        person: pid,
        date:
          typeof p.lastContactAt === 'string' && p.lastContactAt
            ? p.lastContactAt
            : '2026-10-15',
        kind: 'met',
        summary: 'Met previously (migrated from #already-met tag).',
        group: 'ai-coding-summit-2026',
        loggedBy: 'Jack Herrington',
        published: true,
      }
    }
  }

  console.log('Migration summary:')
  console.log(`  From:          ${fromDir}`)
  console.log(`  To:            ${toDir}`)
  console.log(`  People:        ${Object.keys(newPeople).length}`)
  console.log(`  Groups/Events: ${Object.keys(newGroups).length}`)
  console.log(`  Event roles:   ${Object.keys(newEventRoles).length}`)
  console.log(`  Organisations: ${Object.keys(orgs).length}`)
  console.log(`  Interactions:  ${Object.keys(newInteractions).length}`)
  console.log(`  Sources:       ${Object.keys(oldSources).length}`)

  if (dryRun) {
    console.log('Dry-run complete (no files written).')
    return
  }

  setPrmDataDirForTests(toDir)
  ensurePrmInstanceInitialized()
  updatePrmInstanceSettings({
    name: "Jack Herrington's PRM",
    tagline:
      'People in your orbit — TanStack, Creators, Founders, conferences, and friends.',
    approvalRequired: false,
    defaultTheme: 'system',
  })

  // Copy API keys from .env.local if available
  const envCandidates = [
    ...(envFile ? [envFile] : []),
    path.resolve(process.cwd(), '.env.local'),
    '/tmp/jack-crm-backup/.env.local',
  ]
  for (const candidate of envCandidates) {
    if (fs.existsSync(candidate)) {
      const envText = fs.readFileSync(candidate, 'utf8')
      const secretsPath = path.join(toDir, 'secrets.env')
      const currentSecrets = fs.existsSync(secretsPath)
        ? fs.readFileSync(secretsPath, 'utf8')
        : ''
      const merged = `${currentSecrets.trim()}\n\n# Migrated from .env.local\n${envText.trim()}\n`
      fs.writeFileSync(secretsPath, merged, { mode: 0o600 })
      break
    }
  }

  // Copy uploads if any exist
  const srcUploads = path.join(fromDir, 'uploads')
  const dstUploads = path.join(toDir, 'uploads')
  if (fs.existsSync(srcUploads)) {
    fs.cpSync(srcUploads, dstUploads, { recursive: true })
  }

  await import('../src/cms.config')
  const { commitDocument, closeStore } = await import(
    '@tanstack/cms-core/server'
  )

  const collectionsOrder: Array<
    [string, Record<string, Record<string, unknown>>]
  > = [
    ['organisation', orgs],
    ['event', oldEvents],
    ['group', newGroups],
    ['person', newPeople],
    ['talk', oldTalks],
    ['eventRole', newEventRoles],
    ['interaction', newInteractions],
    ['personSource', oldSources],
  ]

  let totalWritten = 0
  for (const [col, docs] of collectionsOrder) {
    for (const [id, doc] of Object.entries(docs)) {
      const cleaned = { ...doc }
      delete cleaned.id
      delete cleaned._revision
      await commitDocument(col, id, cleaned, {
        actor: 'migration',
        summary: "Migrated into Jack Herrington's PRM",
      })
      totalWritten += 1
    }
  }

  // Remove old src/seed.private.ts from repo if present now that it's extracted
  const repoPrivateSeed = path.resolve(process.cwd(), 'src/seed.private.ts')
  if (fs.existsSync(repoPrivateSeed)) {
    fs.unlinkSync(repoPrivateSeed)
  }

  await closeStore()
  console.log(
    `Successfully wrote ${totalWritten} documents into ${toDir}/cms.db.`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
