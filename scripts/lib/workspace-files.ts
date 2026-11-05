import { glob } from 'tinyglobby'

/**
 * The surfaces an API change has to migrate: everything an app author copies
 * from or runs. `onboarding/` has no CMS dependency, so it is left out.
 */
export const SURFACES = [
  'starters',
  'examples',
  'app',
  'docs',
  'packages',
  '.claude/skills',
] as const

export type Surface = (typeof SURFACES)[number]

const SOURCE_EXTENSIONS = 'ts,tsx,mts,cts,js,jsx,mjs,cjs,md,mdx'

/**
 * Never scanned or rewritten. The `*-before` examples are the external
 * sources the migration skills start from, so they keep the source CMS's
 * dialect on purpose.
 */
export const IGNORE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/.output/**',
  '**/.nitro/**',
  '**/.nx/**',
  '**/.tanstack/**',
  '**/.data/**',
  '**/.generated/**',
  '**/routeTree.gen.ts',
  'examples/*-before/**',
  'docs/reference/**',
]

const TEST_PATH =
  /(^|\/)(tests?|__tests__|e2e|fixtures|__fixtures__)\/|\.(test|spec|test-d)\.[cm]?[jt]sx?$/

/** Whether a repo-relative path is test code (tests, fixtures, e2e specs). */
export function isTestPath(path: string): boolean {
  return TEST_PATH.test(path)
}

/** The surface a repo-relative path belongs to. */
export function surfaceOf(path: string): Surface | undefined {
  return SURFACES.find((s) => path === s || path.startsWith(`${s}/`))
}

/**
 * Repo-relative source and Markdown files under `roots` (default: every
 * surface), sorted for stable output.
 */
export async function listWorkspaceFiles(
  cwd: string,
  roots: ReadonlyArray<string> = SURFACES,
): Promise<Array<string>> {
  const patterns = roots.map((root) =>
    /\.[a-z]+$/i.test(root) ? root : `${root}/**/*.{${SOURCE_EXTENSIONS}}`,
  )
  const files = await glob(patterns, {
    cwd,
    dot: true,
    ignore: IGNORE,
  })
  return files.sort()
}
