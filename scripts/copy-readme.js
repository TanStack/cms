import { copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))

// Package READMEs are package-specific; nothing is mirrored from the root.
const targets = []

for (const target of targets) {
  copyFileSync(join(rootDir, 'README.md'), join(rootDir, target))
}
