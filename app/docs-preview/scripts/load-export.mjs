/**
 * Load a cms-export.json into this app's CMS store.
 *
 *   node scripts/load-export.mjs [export-file] [--mode replace|merge]
 *
 * This is the same thing `tanstack-cms import` does — register the app's
 * `defineCms` config for its side effect, then call `importContent` from the
 * app's own `@tanstack/cms-core/server` — done directly through jiti so it
 * does not drag in the CLI's other commands (one of which imports an unbuilt
 * sibling package). Import routes every document through the document-state
 * door: attributed to the `import` actor, audited, with a revision each.
 *
 * The data dir comes from DOCS_PREVIEW_DATA_DIR → CMS_DATA_DIR → <cwd>/.data,
 * matching cms.config.ts and the CLI.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createJiti } from 'jiti'

const args = process.argv.slice(2)
const file = path.resolve(
  args.find((a) => !a.startsWith('--')) ||
    process.env.DOCS_PREVIEW_OUT_FILE ||
    path.join(process.cwd(), '.ingest', 'cms-export.json'),
)
const modeArg = args.indexOf('--mode')
const mode = modeArg >= 0 ? args[modeArg + 1] : 'replace'

if (!existsSync(file)) {
  console.error(`load-export: export file not found: ${file}`)
  process.exit(1)
}

process.env.CMS_DATA_DIR ||=
  process.env.DOCS_PREVIEW_DATA_DIR || path.join(process.cwd(), '.data')

const configFile = path.join(process.cwd(), 'src', 'cms.config.ts')
const jiti = createJiti(pathToFileURL(configFile).href, {
  jsx: true,
  moduleCache: true,
})

await jiti.import(configFile) // registers defineCms(...)
const core = await jiti.import('@tanstack/cms-core/server')

const raw = JSON.parse(readFileSync(file, 'utf8'))
const data = core.parseCmsExport(raw)
const r = await core.importContent(data, { mode })

console.log(
  `load-export: ${r.created} created, ${r.updated} updated, ${r.skipped} skipped, ` +
    `${r.deleted} deleted, ${r.revisions} revision(s) → ${process.env.CMS_DATA_DIR}`,
)
if (r.integrity?.length) {
  console.log(`  integrity notes: ${r.integrity.length}`)
}

// The load is done once the summary is printed. PGlite can leave a handle open
// (an idle connection/worker), so the process won't always exit on its own —
// and `preview.mjs` runs this with a blocking `spawnSync`, so a lingering
// process would stall the whole launcher before it ever serves. Exit explicitly.
process.exit(0)
