// Boots a built TanStack Start app (`.output/server/index.mjs`) and checks
// that server-rendered pages don't fail. Catches a production SSR bundle that
// loads a second copy of React ("Invalid hook call", then a 500 on every page),
// which dev and E2E (both on the Vite dev server) don't exercise.
//
//   node scripts/smoke-ssr.mjs [appDir] [--path /a --path /b]
//
// Run it after `vite build`. `appDir` defaults to the current directory, the
// paths to the public root and the admin at either mount point. Every path must
// answer below 500, and at least one below 400. Content is written to a
// throwaway CMS_DATA_DIR.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const paths = []
let appDir = '.'
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--path') paths.push(args[++i])
  else appDir = args[i]
}
if (paths.length === 0) paths.push('/', '/admin', '/content', '/admin/content')

const root = resolve(appDir)
const entry = join(root, '.output/server/index.mjs')
if (!existsSync(entry)) {
  console.error(`smoke-ssr: ${entry} not found; run \`vite build\` first.`)
  process.exit(1)
}

const port = await new Promise((done, fail) => {
  const probe = createServer()
  probe.once('error', fail)
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address()
    probe.close(() => done(port))
  })
})
const dataDir = mkdtempSync(join(tmpdir(), 'smoke-ssr-'))
let log = ''
const server = spawn(process.execPath, [entry], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    CMS_DATA_DIR: dataDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
server.stdout.on('data', (chunk) => (log += chunk))
server.stderr.on('data', (chunk) => (log += chunk))
const exited = new Promise((done) => server.once('exit', done))

const origin = `http://127.0.0.1:${port}`
const failures = []
let rendered = 0
try {
  const deadline = Date.now() + 30_000
  for (;;) {
    if (server.exitCode !== null) {
      throw new Error(`the server exited with code ${server.exitCode}`)
    }
    try {
      await fetch(origin, { signal: AbortSignal.timeout(2000) })
      break
    } catch {
      if (Date.now() > deadline) throw new Error('the server never answered')
      await new Promise((done) => setTimeout(done, 200))
    }
  }
  for (const path of paths) {
    const response = await fetch(origin + path, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    })
    await response.arrayBuffer()
    const ok = response.status < 500
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${response.status} ${path}`)
    if (!ok) failures.push(`${path} returned ${response.status}`)
    if (response.status < 400) rendered++
  }
  if (rendered === 0) failures.push('no path answered below 400')
  if (/Invalid hook call/.test(log)) {
    failures.push('the server logged "Invalid hook call" (two copies of React)')
  }
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error))
} finally {
  server.kill('SIGTERM')
  await Promise.race([exited, new Promise((done) => setTimeout(done, 5000))])
  if (server.exitCode === null) server.kill('SIGKILL')
  rmSync(dataDir, { recursive: true, force: true })
}

if (failures.length) {
  console.error(`\nsmoke-ssr failed for ${root}:`)
  for (const failure of failures) console.error(`  - ${failure}`)
  console.error(
    `\nServer output:\n${log.trim().split('\n').slice(-40).join('\n')}`,
  )
  process.exit(1)
}
console.log(`smoke-ssr: ${paths.length} path(s) served without a 5xx.`)
