/**
 * Loads the app's CMS config (`defineCms(...)`) the way the app itself
 * would, so the CLI talks to the same storage and media adapters.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createJiti } from 'jiti'
import type * as CoreServerModule from '@tanstack/cms-core/server'

export type CoreServer = typeof CoreServerModule

export const CONFIG_CANDIDATES = [
  'src/cms.config.ts',
  'src/cms.config.tsx',
  'src/cms.config.js',
  'cms.config.ts',
  'cms.config.js',
  'app/cms.config.ts',
]

export function findConfig(cwd: string, explicit?: string): string {
  if (explicit) {
    const file = path.resolve(cwd, explicit)
    if (!existsSync(file)) throw new Error(`Config not found: ${file}`)
    return file
  }
  for (const candidate of CONFIG_CANDIDATES) {
    const file = path.join(cwd, candidate)
    if (existsSync(file)) return file
  }
  throw new Error(
    `No CMS config found in ${cwd} (looked for ${CONFIG_CANDIDATES.join(', ')}). ` +
      'Pass --config <path>, or run `tanstack-cms init`.',
  )
}

/** Load `<cwd>/.env` into `process.env` (existing variables win). */
export function loadEnv(cwd: string): void {
  const file = path.join(cwd, '.env')
  if (existsSync(file)) process.loadEnvFile(file)
}

/**
 * Import the config for its `defineCms` side effect, then import the app's
 * own copy of `@tanstack/cms-core/server` (resolved from the config file).
 */
export async function loadCms(
  cwd: string,
  configPath?: string,
): Promise<{ core: CoreServer; configFile: string }> {
  const configFile = findConfig(cwd, configPath)
  loadEnv(cwd)
  // The default store lives under the app, not wherever the CLI was started.
  process.env.CMS_DATA_DIR ||= path.join(cwd, '.data')
  const jiti = createJiti(pathToFileURL(configFile).href, {
    jsx: true,
    moduleCache: true,
  })
  await jiti.import(configFile)
  const core = await jiti.import<CoreServer>('@tanstack/cms-core/server')
  return { core, configFile }
}
