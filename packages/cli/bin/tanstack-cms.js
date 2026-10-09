#!/usr/bin/env node
// Runs the built CLI; in a source checkout without a build, loads the
// TypeScript sources through jiti instead.
import { existsSync } from 'node:fs'

// node:sqlite is still flagged experimental; that warning is noise here.
const emitWarning = process.emitWarning.bind(process)
process.emitWarning = (warning, ...args) => {
  const type = typeof args[0] === 'string' ? args[0] : args[0]?.type
  if (type === 'ExperimentalWarning' && String(warning).includes('SQLite')) {
    return
  }
  emitWarning(warning, ...args)
}

const dist = new URL('../dist/index.js', import.meta.url)
let mod
if (existsSync(dist)) {
  mod = await import(dist.href)
} else {
  const { createJiti } = await import('jiti')
  mod = await createJiti(import.meta.url).import('../src/index.ts')
}
process.exitCode = await mod.main(process.argv.slice(2))
