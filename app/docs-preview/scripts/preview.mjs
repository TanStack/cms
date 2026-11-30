/**
 * One-command launcher: ingest a docs directory, load it, and serve the preview.
 *
 *   pnpm preview <docs-dir>
 *   DOCS_DIR=<docs-dir> pnpm preview
 *   ANTHROPIC_API_KEY=sk-ant-… pnpm preview <docs-dir>   # enables /ask
 *
 * Each corpus gets its own data + ingest directory (keyed by the source path),
 * so previewing a second tree never collides with the first. The source
 * directory is only ever read.
 */
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'

const docsDir = path.resolve(process.argv[2] || process.env.DOCS_DIR || '')
if (!process.argv[2] && !process.env.DOCS_DIR) {
  console.error(
    'Usage: pnpm preview <docs-dir>   (or DOCS_DIR=<docs-dir> pnpm preview)',
  )
  process.exit(1)
}
if (!existsSync(docsDir) || !statSync(docsDir).isDirectory()) {
  console.error(`Not a directory: ${docsDir}`)
  process.exit(1)
}

const name = path.basename(docsDir) || 'docs'
const id = createHash('sha256').update(docsDir).digest('hex').slice(0, 8)
const key = `${name}-${id}`
const dataDir = path.resolve(`.data-${key}`)
const ingestDir = path.resolve(`.ingest-${key}`)
const title =
  process.env.DOCS_PREVIEW_TITLE ||
  name.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

const env = {
  ...process.env,
  DOCS_PREVIEW_DATA_DIR: dataDir,
  CMS_DATA_DIR: dataDir,
  DOCS_PREVIEW_INGEST_DIR: ingestDir,
  DOCS_PREVIEW_TITLE: title,
}

function run(step, file, args) {
  console.log(`\n▸ ${step}`)
  const r = spawnSync(process.execPath, [file, ...args], {
    stdio: 'inherit',
    env,
  })
  if (r.status !== 0) {
    console.error(`\n✗ ${step} failed.`)
    process.exit(r.status ?? 1)
  }
}

console.log(`docs-preview: "${title}"`)
console.log(`  source : ${docsDir} (read-only)`)
console.log(`  data   : ${dataDir}`)

run('Ingest (read-only)', 'scripts/ingest-docs.mjs', [docsDir, ingestDir])
run('Load into the CMS', 'scripts/load-export.mjs', [
  path.join(ingestDir, 'cms-export.json'),
  '--mode',
  'replace',
])

console.log(`\n▸ Serving — http://localhost:3017  (Ctrl-C to stop)`)
if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
  console.log(
    '  (no ANTHROPIC_API_KEY — /ask is off; set one or use /ai-settings)',
  )
}
const serve = spawn('pnpm', ['dev'], { stdio: 'inherit', env })
serve.on('exit', (code) => process.exit(code ?? 0))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => serve.kill(sig))
