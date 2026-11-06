/**
 * Child process for `scripts/verify-definitions.ts`: load one
 * `cms.definition.ts` behind the definition guard, call its accessors, and
 * print the result as one line of JSON.
 *
 * Run as `node --import tsx scripts/lib/load-definition.mjs <file>`. The guard
 * is registered after `tsx`, so it sees every specifier first.
 */
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { ERROR_NAME } from './definition-guard.mjs'

register('./definition-guard.mjs', import.meta.url)

const ACCESSORS = ['adminBasePath', 'collections', 'pluginRoutes', 'routeKeys']

function isDefinition(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    ACCESSORS.every((name) => typeof value[name] === 'function')
  )
}

function findDefinition(mod) {
  if (isDefinition(mod.definition)) return mod.definition
  if (isDefinition(mod.default)) return mod.default
  return Object.values(mod).find(isDefinition)
}

/** Call each accessor and return what's wrong with its value, if anything. */
function checkAccessors(definition) {
  const problems = []
  const values = {}
  const check = (name, test, describe) => {
    try {
      const value = definition[name]()
      values[name] = describe(value)
      if (!test(value)) problems.push(`${name}() returned ${values[name]}`)
    } catch (error) {
      problems.push(`${name}() threw: ${error?.message ?? error}`)
    }
  }
  const isArray = (v) => Array.isArray(v)
  check(
    'adminBasePath',
    (v) => typeof v === 'string',
    (v) => JSON.stringify(v),
  )
  check(
    'collections',
    (v) => isArray(v) && v.every((c) => typeof c?.name === 'string'),
    (v) => (isArray(v) ? `${v.length} collection(s)` : JSON.stringify(v)),
  )
  check(
    'pluginRoutes',
    (v) => isArray(v?.routes) && isArray(v?.adminRoutes),
    (v) =>
      isArray(v?.routes) && isArray(v?.adminRoutes)
        ? `${v.routes.length} route(s), ${v.adminRoutes.length} admin route(s)`
        : JSON.stringify(v),
  )
  check(
    'routeKeys',
    (v) => isArray(v) && v.length > 0 && v.every((k) => typeof k === 'string'),
    (v) => (isArray(v) ? `${v.length} key(s)` : JSON.stringify(v)),
  )
  return { problems, values }
}

const file = process.argv[2]
const result = { file, violations: [], accessors: undefined, error: undefined }
try {
  const mod = await import(pathToFileURL(file).href)
  const definition = findDefinition(mod)
  if (!definition) {
    result.violations.push({
      rule: 'no definition export',
      detail:
        'export the `defineCmsDefinition(...)` result as `definition` or default',
    })
  } else {
    const { problems, values } = checkAccessors(definition)
    result.accessors = values
    for (const detail of problems) {
      result.violations.push({ rule: 'accessor', detail })
    }
  }
} catch (error) {
  const message = String(error?.message ?? error)
  const forbidden = parseForbidden(message)
  if (forbidden) result.violations.push(forbidden)
  else result.error = message
}

function parseForbidden(message) {
  const at = message.indexOf(`${ERROR_NAME} `)
  if (at === -1) return undefined
  try {
    const { specifier, importer, rule } = JSON.parse(
      message.slice(at + ERROR_NAME.length + 1),
    )
    return { rule, specifier, importer }
  } catch {
    return undefined
  }
}
process.stdout.write(`${JSON.stringify(result)}\n`)
