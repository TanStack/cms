import path from 'node:path'
import { evacuateWordPress } from '@tanstack/cms-migrate-wp'
import {
  applySkillToBase,
  applySkillToCode,
  listSkills,
} from '@tanstack/cms-skills'
import type { Io } from '../io'

export interface MigrateWpCommandOptions {
  url?: string
  wxr?: string
  uploads?: string
  out?: string
  target?: 'code' | 'base'
  installSkills?: boolean
  cwd: string
}

export async function migrateWpCommand(
  options: MigrateWpCommandOptions,
  io: Io,
): Promise<number> {
  if (!options.url && !options.wxr) {
    io.error(
      'Usage: tanstack-cms migrate-wp (--url <url> | --wxr <file>) [--uploads <dir>] [--out <dir>] [--target code|base] [--install-skills]',
    )
    return 2
  }
  const target = options.target ?? 'code'
  if (target !== 'code' && target !== 'base') {
    io.error('--target must be either "code" or "base"')
    return 2
  }

  const outDir = path.resolve(options.cwd, options.out ?? '.')
  const wxrPath = options.wxr
    ? path.resolve(options.cwd, options.wxr)
    : undefined
  const uploadsDir = options.uploads
    ? path.resolve(options.cwd, options.uploads)
    : undefined

  const result = await evacuateWordPress({
    url: options.url,
    wxr: wxrPath,
    uploadsDir,
    outDir,
    target,
    installSkills: options.installSkills ?? true,
    onProgress: (step) => {
      io.log(`[${step.stage}] ${step.message}`)
    },
  })

  io.log(
    `WordPress evacuation complete: ${result.documents.length} document(s), ${result.redirects.length} redirect(s), ${result.detectedSkills.length} skill(s).`,
  )
  return 0
}

export interface SkillCommandOptions {
  subcommand?: string
  skillId?: string
  target?: 'code' | 'base'
  out?: string
  cwd: string
}

export async function skillCommand(
  options: SkillCommandOptions,
  io: Io,
): Promise<number> {
  const sub = options.subcommand ?? 'list'
  if (sub === 'list') {
    for (const s of listSkills()) {
      io.log(
        `${s.slug} (${s.id}) — replaces: ${s.replacesWpPlugins.join(', ')}`,
      )
    }
    return 0
  }

  if (sub === 'add' || sub === 'install') {
    if (!options.skillId) {
      io.error('Usage: tanstack-cms skill add <skill-id> [--target code|base]')
      return 2
    }
    const target = options.target ?? 'code'
    const projectRoot = path.resolve(options.cwd, options.out ?? '.')
    if (target === 'base') {
      const res = await applySkillToBase(options.skillId)
      io.log(res.summary)
      return 0
    }
    const res = await applySkillToCode(options.skillId, projectRoot)
    io.log(
      `Installed ${res.skillId} into ${projectRoot} (${res.filesWritten.length} file(s) written).`,
    )
    return 0
  }

  io.error(`Unknown skill subcommand: ${sub}. Expected "list" or "add".`)
  return 2
}
