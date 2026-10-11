import { rmSync } from 'node:fs'

// Reset only when starting the browser suite, never during config discovery.
rmSync(new URL('../node_modules/.e2e-data', import.meta.url), {
  recursive: true,
  force: true,
})
