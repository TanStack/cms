import { spawnSync } from 'node:child_process'

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}

const workspaceResult = run('pnpm', ['-r', '--depth', '-1', 'list', '--json'])
if (workspaceResult.status !== 0) {
  throw new Error(
    workspaceResult.stderr || 'Could not list workspace packages.',
  )
}

const packages = JSON.parse(workspaceResult.stdout).filter(
  (pkg) =>
    pkg.private !== true &&
    typeof pkg.name === 'string' &&
    typeof pkg.version === 'string',
)
const unpublished = []

for (const pkg of packages) {
  const specifier = `${pkg.name}@${pkg.version}`
  const result = run('npm', ['view', specifier, 'version', '--json'])
  if (result.status === 0) continue

  const output = `${result.stdout}\n${result.stderr}`
  if (/\bE404\b|404 Not Found|No match found for version/i.test(output)) {
    unpublished.push(specifier)
    continue
  }

  throw new Error(
    `Could not verify ${specifier} against npm.\n${output.trim()}`,
  )
}

if (unpublished.length === 0) {
  console.log(
    'Every non-private workspace package version is already present on npm.',
  )
} else {
  console.log(
    'Local package versions absent from npm that changeset publish may select:',
  )
  for (const specifier of unpublished) console.log(`- ${specifier}`)
  console.log(
    '\nConfigure trusted publishing for every listed package before enabling a release.',
  )
}
