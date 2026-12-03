import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'

/**
 * The capability-seam lock-in: the engine's own entries must never pull an
 * optional capability package into their static bundle graph, and the opt-in
 * entries must. This is what actually makes AI / code-mode / MCP / embedded
 * storage addable rather than always-present — a dynamic `import()` would not
 * be enough (esbuild inlines those into a single-file bundle), so these are the
 * tests that keep the seams honest.
 *
 * Markers are matched against esbuild metafile input paths (pnpm-style, e.g.
 * `.../node_modules/@tanstack/ai/dist/...`), so the trailing `/` pins the exact
 * package and avoids matching siblings (`@tanstack/ai` vs `@tanstack/ai-mcp`).
 */
const CAPABILITY_MARKERS = {
  'embedded storage (PGlite)': '/@electric-sql/pglite/',
  'store-postgres': '/@tanstack/cms-store-postgres/',
  '@tanstack/ai': '/@tanstack/ai/',
  'AI code-mode': '/@tanstack/ai-code-mode/',
  'QuickJS isolate': '/@tanstack/ai-isolate-quickjs/',
  'HTTP MCP (ai-mcp)': '/@tanstack/ai-mcp/',
  'MCP SDK': '/@modelcontextprotocol/',
  'MCP-B transport': '/@mcp-b/',
  sucrase: '/sucrase/',
} as const

async function bundleInputs(entry: string): Promise<Array<string>> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(`../src/${entry}`, import.meta.url))],
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
  })
  return Object.keys(result.metafile.inputs)
}

function pull(inputs: Array<string>, marker: string): boolean {
  return inputs.some((i) => i.includes(marker))
}

describe('bundle seams — engine entries are capability-free', () => {
  it('@tanstack/cms-core/server pulls no optional capability', async () => {
    const inputs = await bundleInputs('server.ts')
    for (const [name, marker] of Object.entries(CAPABILITY_MARKERS)) {
      expect(pull(inputs, marker), `core/server must not bundle ${name}`).toBe(
        false,
      )
    }
  })

  it('@tanstack/cms-core (main) pulls no optional capability', async () => {
    const inputs = await bundleInputs('index.ts')
    for (const [name, marker] of Object.entries(CAPABILITY_MARKERS)) {
      expect(pull(inputs, marker), `core (main) must not bundle ${name}`).toBe(
        false,
      )
    }
  })

  it('@tanstack/cms-core/read pulls no optional capability', async () => {
    const inputs = await bundleInputs('read.ts')
    for (const [name, marker] of Object.entries(CAPABILITY_MARKERS)) {
      expect(pull(inputs, marker), `core/read must not bundle ${name}`).toBe(
        false,
      )
    }
  })
})

describe('bundle seams — opt-in entries carry their capability', () => {
  it('@tanstack/cms-core/ai bundles @tanstack/ai', async () => {
    const inputs = await bundleInputs('ai.ts')
    expect(pull(inputs, CAPABILITY_MARKERS['@tanstack/ai'])).toBe(true)
  })

  it('@tanstack/cms-core/interfaces-quickjs bundles the isolate + code-mode', async () => {
    const inputs = await bundleInputs('interfaces-quickjs.ts')
    expect(pull(inputs, CAPABILITY_MARKERS['QuickJS isolate'])).toBe(true)
    expect(pull(inputs, CAPABILITY_MARKERS['AI code-mode'])).toBe(true)
  })
})
