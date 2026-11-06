/**
 * A `module.register()` resolve hook for `scripts/verify-definitions.ts`. It
 * makes every import a `cms.definition.ts` must not pull in, directly or
 * transitively, fail with a `ForbiddenDefinitionImport` error.
 *
 * Plain JavaScript: hooks run on Node's loader thread, where the TypeScript
 * loader registered for the definition itself does not apply.
 */
import { fileURLToPath } from 'node:url'

export const ERROR_NAME = 'ForbiddenDefinitionImport'

/** Packages a definition can't import, root and subpaths alike. */
const PACKAGES = [
  ['react', 'React'],
  ['react-dom', 'React DOM'],
  ['@tanstack/react-start', 'TanStack Start'],
  ['@tanstack/react-router', 'TanStack Router (React)'],
  ['@tanstack/cms-core/server', 'CMS server code'],
]

/** Packages whose root a definition can't import; subpaths are allowed. */
const ROOTS = [
  ['@tanstack/cms-ui-react', 'the React UI package root'],
  ['@tanstack/cms-core', 'the CMS core root'],
]

/**
 * The core root's workspace source. Vite loads `vite.config.ts` in plain Node,
 * which can't resolve its extensionless relative imports, so reaching it by
 * path fails there even though `tsx` loads it.
 */
const CORE_ROOT_SOURCE = fileURLToPath(
  new URL('../../packages/core/src/index.ts', import.meta.url),
)

const SERVER_FILE = /(^|[/\\])[^/\\]*\.server(\.[^/\\]*)?$/
const JSX_FILE = /\.[jt]sx$/

/** The rule `specifier` (or the file it resolved to) breaks, if any. */
export function forbiddenRule(specifier, url) {
  for (const [name, label] of PACKAGES) {
    if (specifier === name || specifier.startsWith(`${name}/`)) return label
  }
  for (const [name, label] of ROOTS) {
    if (specifier === name) return label
  }
  const path = url?.startsWith('file:') ? fileURLToPath(url) : specifier
  if (path === CORE_ROOT_SOURCE) return 'the CMS core root'
  if (JSX_FILE.test(path)) return 'a .tsx/.jsx module'
  if (SERVER_FILE.test(path) || SERVER_FILE.test(specifier)) {
    return 'a *.server.* module'
  }
  return undefined
}

function forbidden(specifier, parentURL, rule) {
  const detail = JSON.stringify({ specifier, importer: parentURL, rule })
  const error = new Error(`${ERROR_NAME} ${detail}`)
  error.name = ERROR_NAME
  return error
}

export async function resolve(specifier, context, nextResolve) {
  const before = forbiddenRule(specifier)
  if (before) throw forbidden(specifier, context.parentURL, before)
  const resolved = await nextResolve(specifier, context)
  const after = forbiddenRule(specifier, resolved.url)
  if (after) throw forbidden(specifier, context.parentURL, after)
  return resolved
}
