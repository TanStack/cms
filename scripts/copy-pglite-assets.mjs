// PGlite loads its WASM runtime (`pglite.wasm`/`initdb.wasm`), filesystem image
// (`pglite.data`), and contrib extension bundles (`pg_trgm.tar.gz`, …) as binary
// files at runtime, resolving them relative to its own module via
// `import.meta.url` / emscripten's `locateFile`. The production build inlines
// PGlite into the nitro server chunk, which repoints those lookups at
// `.output/server/_ssr` (and the server root) where the assets don't ship — so
// the embedded engine 500s with "Extension bundle not found" / "ENOENT
// pglite.data". nitro doesn't trace these non-JS assets, so copy them into both
// locations the inlined loader probes, after `vite build`.
//
// Shared across every example that runs on the embedded PGlite engine. Run it
// from the app directory (`node ../../scripts/copy-pglite-assets.mjs`); the app
// root is taken from the current working directory.
import { createRequire } from 'node:module'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const root = resolve(process.cwd())
// Resolve PGlite from the calling app's dependencies (this shared script lives
// at the repo root, which doesn't declare PGlite — each embedded-engine app
// does). The package blocks `./package.json` in its `exports`, so resolve the
// main entry (`dist/index.js`) and take its directory as the asset source.
const require = createRequire(join(root, 'package.json'))
const distDir = dirname(require.resolve('@electric-sql/pglite'))

const serverDir = join(root, '.output/server')
if (!existsSync(serverDir)) {
  console.error(
    `copy-pglite-assets: ${serverDir} not found; run \`vite build\` first.`,
  )
  process.exit(1)
}

// The inlined PGlite chunk resolves its data/wasm via `import.meta.url`, so the
// assets must sit next to it — but nitro's chunk directory (`_libs`, `_ssr`, …)
// isn't stable across builds. Find every chunk that references `pglite.data`
// and target its directory, plus the server root (emscripten `locateFile`'s
// base for the extension tarballs).
function chunkDirs(dir) {
  const found = new Set()
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (
        name.endsWith('.mjs') &&
        readFileSync(full, 'utf8').includes('pglite.data')
      )
        found.add(d)
    }
  }
  walk(dir)
  return [...found]
}

const targets = [serverDir, ...chunkDirs(serverDir)]
const isAsset = (name) =>
  /\.(data|wasm)$/.test(name) || name.endsWith('.tar.gz')

let copied = 0
for (const name of readdirSync(distDir).filter(isAsset)) {
  for (const target of targets) {
    mkdirSync(target, { recursive: true })
    cpSync(join(distDir, name), join(target, name))
    copied++
  }
}
const rel = targets.map((t) => t.slice(serverDir.length) || '/').join(', ')
console.log(
  `copy-pglite-assets: copied ${copied} files into .output/server [${rel}]`,
)
