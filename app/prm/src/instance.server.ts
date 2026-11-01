import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { z } from 'zod'

export const PrmInstanceSettingsSchema = z.object({
  name: z.string().min(1).default('My PRM'),
  tagline: z
    .string()
    .default(
      'Recall people by what they do — for you, your team, or your family.',
    ),
  approvalRequired: z.boolean().default(false),
  defaultTheme: z.enum(['light', 'dark', 'system']).default('system'),
  aiModel: z.string().default('claude-sonnet-4-6'),
  searchProvider: z.enum(['exa', 'tavily', 'stub']).default('exa'),
  host: z.string().default('0.0.0.0'),
  port: z.number().int().positive().default(3024),
})

export type PrmInstanceSettings = z.infer<typeof PrmInstanceSettingsSchema>

export interface PublicInstanceInfo {
  name: string
  tagline: string
  approvalRequired: boolean
  defaultTheme: 'light' | 'dark' | 'system'
  aiModel: string
  searchProvider: 'exa' | 'tavily' | 'stub'
  aiConfigured: boolean
  dataDir: string
  hasUsers: boolean
}

let cachedDataDir: string | null = null
let cachedSettings: PrmInstanceSettings | null = null
let initialized = false

function parseArgvDataDir(): string | undefined {
  const argv = process.argv
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg) continue
    if ((arg === '--data' || arg === '-d') && argv[i + 1]) {
      return argv[i + 1]
    }
    if (arg.startsWith('--data=')) {
      return arg.slice('--data='.length)
    }
  }
  return undefined
}

export function resolvePrmDataDir(): string {
  if (cachedDataDir) return cachedDataDir
  const raw =
    process.env.PRM_DATA_DIR ||
    parseArgvDataDir() ||
    process.env.CMS_DATA_DIR ||
    path.resolve(process.cwd(), '.data')
  const resolved = path.resolve(raw).replace(/\/+$/, '')
  cachedDataDir = resolved
  process.env.PRM_DATA_DIR = resolved
  process.env.CMS_DATA_DIR = resolved
  return resolved
}

export function setPrmDataDirForTests(dir: string): void {
  const resolved = path.resolve(dir).replace(/\/+$/, '')
  cachedDataDir = resolved
  cachedSettings = null
  initialized = false
  process.env.PRM_DATA_DIR = resolved
  process.env.CMS_DATA_DIR = resolved
  ensurePrmInstanceInitialized()
}

function parseEnvContent(content: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

function loadAndEnsureSecretsEnv(dataDir: string): void {
  const secretsPath = path.join(dataDir, 'secrets.env')
  let existingContent = ''
  let parsed: Record<string, string> = {}
  if (fs.existsSync(secretsPath)) {
    existingContent = fs.readFileSync(secretsPath, 'utf8')
    parsed = parseEnvContent(existingContent)
  }

  for (const [k, v] of Object.entries(parsed)) {
    if (!process.env[k] && v) {
      process.env[k] = v
    }
  }

  const linesToAppend: Array<string> = []
  const ensureSecret = (envKey: string, fallbackEnvKey?: string) => {
    const current =
      process.env[envKey] ||
      (fallbackEnvKey ? process.env[fallbackEnvKey] : undefined) ||
      parsed[envKey]
    if (current) {
      process.env[envKey] = current
      if (fallbackEnvKey && !process.env[fallbackEnvKey]) {
        process.env[fallbackEnvKey] = current
      }
      return
    }
    const generated = crypto.randomBytes(32).toString('hex')
    process.env[envKey] = generated
    if (fallbackEnvKey) {
      process.env[fallbackEnvKey] = generated
    }
    linesToAppend.push(`${envKey}=${generated}`)
  }

  ensureSecret('PRM_AUTH_SECRET', 'CMS_AUTH_SECRET')
  if (!process.env.CMS_AUTH_SECRET && process.env.PRM_AUTH_SECRET) {
    process.env.CMS_AUTH_SECRET = process.env.PRM_AUTH_SECRET
  }

  if (!fs.existsSync(secretsPath) || linesToAppend.length > 0) {
    const header = existingContent
      ? existingContent.replace(/\s*$/, '\n')
      : [
          '# PRM instance secrets (never committed, mode 0600)',
          '# Populate ANTHROPIC_API_KEY and EXA_API_KEY / TAVILY_API_KEY to enable AI & web enrichment.',
          '# ANTHROPIC_API_KEY=',
          '# EXA_API_KEY=',
          '# TAVILY_API_KEY=',
          '',
        ].join('\n')
    const next =
      linesToAppend.length > 0
        ? `${header}${linesToAppend.join('\n')}\n`
        : header
    fs.writeFileSync(secretsPath, next, { mode: 0o600 })
    try {
      fs.chmodSync(secretsPath, 0o600)
    } catch {
      // ignore chmod errors on filesystems that don't support POSIX modes
    }
  }
}

export function ensurePrmInstanceInitialized(): {
  dataDir: string
  settings: PrmInstanceSettings
} {
  const dataDir = resolvePrmDataDir()
  if (initialized && cachedSettings) {
    return { dataDir, settings: cachedSettings }
  }

  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true })
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true })

  loadAndEnsureSecretsEnv(dataDir)

  const configPath = path.join(dataDir, 'prm.json')
  let rawJson: unknown = {}
  if (fs.existsSync(configPath)) {
    try {
      rawJson = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    } catch {
      rawJson = {}
    }
  }

  const parsed = PrmInstanceSettingsSchema.parse(rawJson)
  cachedSettings = parsed
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(configPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
  }

  if (parsed.searchProvider && !process.env.SEARCH_PROVIDER) {
    process.env.SEARCH_PROVIDER = parsed.searchProvider
  }

  initialized = true
  return { dataDir, settings: parsed }
}

export function getPrmInstanceSettings(): PrmInstanceSettings {
  return ensurePrmInstanceInitialized().settings
}

export function updatePrmInstanceSettings(
  patch: Partial<PrmInstanceSettings>,
): PrmInstanceSettings {
  const { dataDir, settings } = ensurePrmInstanceInitialized()
  const merged = PrmInstanceSettingsSchema.parse({ ...settings, ...patch })
  cachedSettings = merged
  const configPath = path.join(dataDir, 'prm.json')
  fs.writeFileSync(configPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8')
  if (patch.searchProvider) {
    process.env.SEARCH_PROVIDER = merged.searchProvider
  }
  return merged
}

export function getAuthSecret(): string {
  ensurePrmInstanceInitialized()
  return (
    process.env.PRM_AUTH_SECRET ||
    process.env.CMS_AUTH_SECRET ||
    'prm-dev-fallback-secret-do-not-use-in-prod'
  )
}
