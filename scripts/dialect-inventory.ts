/**
 * Counts the API-dialect markers the core API refactor is removing (see the
 * refactor plan's phase 0), so the counts are visible in CI.
 *
 *   tsx scripts/dialect-inventory.ts           print the inventory
 *   tsx scripts/dialect-inventory.ts --json    print it as JSON
 *   tsx scripts/dialect-inventory.ts --check   print it against the baseline; fail if a retired marker is back
 *   tsx scripts/dialect-inventory.ts --write   rewrite the baseline from the current counts
 *
 * Counts are matches, not files, split into non-test and test code. The
 * baseline is `scripts/dialect-inventory.baseline.json`. A marker whose
 * baseline non-test count is 0 is retired: the check fails if it reappears in
 * non-test code. Any other change, growth included, is only reported, so
 * parallel PRs don't all edit the baseline. Run `--write` when a PR retires a
 * marker.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  SURFACES,
  isTestPath,
  listWorkspaceFiles,
  surfaceOf,
} from './lib/workspace-files'
import type { Surface } from './lib/workspace-files'

interface Marker {
  id: string
  /** What the marker stands for, shown in the report. */
  label: string
  /** Counted in every scanned file unless `files` narrows it. */
  pattern: RegExp
  /** Repo-relative files to count in, instead of every scanned file. */
  files?: ReadonlyArray<string>
  /** Repo-relative files never counted, such as upgrade notes that name a removed API. */
  except?: ReadonlyArray<string>
  /** Counts per file; defaults to the number of `pattern` matches. */
  count?: (text: string) => number
}

const SEO_CASCADE_LIST = /for \(const \w+ of \[([^\]]*)\]/g

export const MARKERS: ReadonlyArray<Marker> = [
  {
    id: 'publishedOnly',
    label: '`publishedOnly` read flag',
    pattern: /\bpublishedOnly\b/g,
  },
  {
    id: 'publicRead',
    label: '`publicRead` access shorthand',
    pattern: /\bpublicRead\b/g,
  },
  {
    id: 'queryDocuments',
    label: '`queryDocuments` read verb',
    pattern: /\bqueryDocuments\b/g,
  },
  {
    id: 'readDocument',
    label: '`readDocument` read verb',
    pattern: /\breadDocument\b/g,
  },
  {
    id: 'readDocumentBySlug',
    label: '`readDocumentBySlug(As)` read verb (removed)',
    pattern: /\breadDocumentBySlug(?:As)?\b/g,
    except: [
      'docs/deployment/upgrading.md',
      'docs/architecture/terminology.md',
    ],
  },
  {
    id: 'findDocumentBySlug',
    label: '`findDocumentBySlug(As)` read verb (removed)',
    pattern: /\bfindDocumentBySlug(?:As)?\b/g,
    except: [
      'docs/deployment/upgrading.md',
      'docs/architecture/terminology.md',
    ],
  },
  {
    id: 'getPublicDocument',
    label: '`getPublicDocument` read verb',
    pattern: /\bgetPublicDocument\b/g,
  },
  {
    id: 'listPublishedDocuments',
    label: '`listPublishedDocuments` read verb (removed)',
    pattern: /\blistPublishedDocuments\b/g,
    except: [
      'docs/deployment/upgrading.md',
      'docs/architecture/terminology.md',
    ],
  },
  {
    id: 'collectionsRecord',
    label: 'Record-form `collections: {`',
    // `parseArgs` options (`collections: { type: 'string' }`) aren't configs,
    // and the runtime config's `collections: { post: { hooks, access,
    // storage } }` attaches to the definition's collections by name.
    pattern:
      /\bcollections:\s*\{(?!\s*type:)(?![\s,]*[\w$'"-]+\s*:\s*\{(?:\s|\/\/[^\n]*\n)*(?:hooks|access|storage)\b)/g,
  },
  {
    id: 'uiReactToolsImport',
    label: '`@tanstack/cms-ui-react/tools` imports',
    pattern: /['"`]@tanstack\/cms-ui-react\/tools['"`]/g,
  },
  {
    id: 'cmsVirtualRoutes',
    label: '`cmsVirtualRoutes` route builder',
    pattern: /\bcmsVirtualRoutes\b/g,
    except: ['docs/deployment/upgrading.md'],
  },
  {
    id: 'staged',
    label: '`staged` result/option property',
    // `staged: false` is the canonical committed read (`get({ staged: false })`).
    pattern:
      /\.staged\b|\bstaged\??\s*:(?!\s*false\b)|[{,]\s*staged\s*(?=[,}])/g,
  },
  {
    id: 'pendingId',
    label: '`pendingId`',
    pattern: /\bpendingId\b/g,
  },
  {
    id: 'hookBeforeValidate',
    label: 'legacy hook alias `beforeValidate`',
    pattern: /\bbeforeValidate\b/g,
  },
  {
    id: 'hookBeforeChange',
    label: 'legacy hook alias `beforeChange`',
    pattern: /\bbeforeChange\b/g,
  },
  {
    id: 'hookBeforeDelete',
    label: 'legacy hook alias `beforeDelete`',
    pattern: /\bbeforeDelete\b/g,
  },
  {
    id: 'hookAfterRead',
    label: 'legacy hook alias `afterRead`',
    pattern: /\bafterRead\b/g,
  },
  {
    id: 'currentSession',
    label: 'ambient `currentSession(`',
    pattern: /\bcurrentSession\(/g,
  },
  {
    id: 'runWithSession',
    label: 'ambient `runWithSession(`',
    pattern: /\brunWithSession\(/g,
  },
  {
    id: 'searchContexts',
    label: '`RelationSearchContext` / `PaletteSearchContext`',
    pattern: /\b(?:RelationSearchContext|PaletteSearchContext)\b/g,
  },
  {
    id: 'shortEventNames',
    label:
      'short content-event aliases (`publish`, `change`, …) for `document.*` (removed)',
    // The alias type, and subscriptions or comparisons by a short name.
    pattern:
      /\bCmsEventAlias\b|(?:\bevents:\s*\[\s*|\.event\s*===?\s*|\bonCmsEvent\(\s*\[?\s*)['"](?:publish|unpublish|delete|change|update)['"]/g,
    except: [
      'docs/deployment/upgrading.md',
      'docs/architecture/terminology.md',
    ],
  },
  {
    id: 'removedWriteOps',
    label: '`saveDoc` / `createDoc` / `actOnChange` write operations (removed)',
    pattern: /\b(?:saveDoc|createDoc|actOnChange)\b/g,
    except: [
      'docs/deployment/upgrading.md',
      'docs/architecture/terminology.md',
    ],
  },
  {
    id: 'removedAgentTools',
    label: '`create_document` / `update_document` agent tools (removed)',
    pattern: /\b(?:create_document|update_document)\b/g,
    except: [
      'docs/deployment/upgrading.md',
      'docs/architecture/terminology.md',
    ],
  },
  {
    id: 'seoCascadeFields',
    label: 'field names in `lib/seo.ts` cascade lists',
    pattern: SEO_CASCADE_LIST,
    files: ['packages/core/src/lib/seo.ts'],
    count: (text) =>
      [...text.matchAll(SEO_CASCADE_LIST)].reduce(
        (sum, m) => sum + ((m[1] ?? '').match(/['"][^'"]+['"]/g)?.length ?? 0),
        0,
      ),
  },
  {
    id: 'camelAgentToolNames',
    label:
      "camelCase agent tool-name strings (`name: 'listSkills'`; now agentToolName snake_case)",
    // The quoted tool-name string in an op/tool definition — not the JS
    // identifier exports, nor backtick doc-comment references to the function.
    // Retired: all agent tool names derive from agentToolName (snake_case) — D9.
    pattern: /['"](?:listSkills|proposeSkillInstall)['"]/g,
  },
]

export interface Counts {
  nonTest: number
  test: number
}

export interface Inventory {
  markers: Record<string, Counts & { bySurface: Record<string, Counts> }>
}

interface Baseline {
  $comment?: string
  markers: Record<string, Counts>
}

const BASELINE_PATH = resolve(
  import.meta.dirname,
  'dialect-inventory.baseline.json',
)

function countIn(marker: Marker, text: string): number {
  if (marker.count) return marker.count(text)
  return text.match(marker.pattern)?.length ?? 0
}

export async function takeInventory(cwd: string): Promise<Inventory> {
  const files = await listWorkspaceFiles(cwd)
  const markers: Inventory['markers'] = {}
  for (const m of MARKERS) {
    markers[m.id] = { nonTest: 0, test: 0, bySurface: {} }
  }
  for (const file of files) {
    const text = readFileSync(resolve(cwd, file), 'utf8')
    const kind = isTestPath(file) ? 'test' : 'nonTest'
    const surface = surfaceOf(file) as Surface
    for (const m of MARKERS) {
      if (m.files && !m.files.includes(file)) continue
      if (m.except?.includes(file)) continue
      const n = countIn(m, text)
      if (!n) continue
      const entry = markers[m.id]!
      entry[kind] += n
      const bySurface = (entry.bySurface[surface] ??= { nonTest: 0, test: 0 })
      bySurface[kind] += n
    }
  }
  return { markers }
}

function printTable(inv: Inventory, baseline?: Baseline): void {
  const rows = MARKERS.map((m) => {
    const c = inv.markers[m.id]!
    const b = baseline?.markers[m.id]
    const surfaces = SURFACES.filter((s) => c.bySurface[s])
      .map((s) => {
        const sc = c.bySurface[s]!
        return `${s} ${sc.nonTest}${sc.test ? `+${sc.test}t` : ''}`
      })
      .join(', ')
    const delta = (now: number, was: number | undefined) =>
      was === undefined || was === now
        ? ''
        : ` (${now > was ? '+' : ''}${now - was})`
    return [
      m.id,
      `${c.nonTest}${delta(c.nonTest, b?.nonTest)}`,
      `${c.test}${delta(c.test, b?.test)}`,
      surfaces || '-',
    ]
  })
  const head = ['marker', 'non-test', 'test', 'by surface (non-test+test)']
  const widths = head.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => r[i]!.length)),
  )
  const line = (cells: Array<string>) =>
    cells.map((c, i) => c.padEnd(widths[i]!)).join('  ')
  console.log(line(head))
  console.log(line(widths.map((w) => '-'.repeat(w))))
  for (const r of rows) console.log(line(r))
}

function toBaseline(inv: Inventory): Baseline {
  return {
    $comment:
      'Dialect-inventory baseline. A marker with nonTest 0 is retired and must not come back in non-test code; regenerate with `pnpm dialects:update` when a PR retires one.',
    markers: Object.fromEntries(
      MARKERS.map((m) => {
        const { nonTest, test } = inv.markers[m.id]!
        return [m.id, { nonTest, test }]
      }),
    ),
  }
}

function readBaseline(): Baseline {
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline
}

export interface Comparison {
  /** Retired markers (baseline non-test 0) back in non-test code. Fails the check. */
  reappeared: Array<string>
  /** Counts above the baseline. Reported only. */
  grew: Array<string>
  /** Markers now gone from non-test code that the baseline doesn't retire yet. */
  retirable: Array<string>
}

export function compareToBaseline(
  inv: Inventory,
  baseline: Baseline,
): Comparison {
  const result: Comparison = { reappeared: [], grew: [], retirable: [] }
  for (const m of MARKERS) {
    const now = inv.markers[m.id]!
    const was = baseline.markers[m.id]
    if (!was) continue
    if (was.nonTest === 0 && now.nonTest > 0) {
      result.reappeared.push(`${m.id}: ${now.nonTest} non-test match(es)`)
    } else if (was.nonTest > 0 && now.nonTest === 0) {
      result.retirable.push(m.id)
    }
    for (const kind of ['nonTest', 'test'] as const) {
      if (now[kind] > was[kind]) {
        result.grew.push(`${m.id} (${kind}): ${was[kind]} -> ${now[kind]}`)
      }
    }
  }
  return result
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2))
  const cwd = resolve(import.meta.dirname, '..')
  const inv = await takeInventory(cwd)

  if (args.has('--json')) {
    console.log(JSON.stringify(inv, null, 2))
    return
  }
  if (args.has('--write')) {
    writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify(toBaseline(inv), null, 2)}\n`,
    )
    printTable(inv)
    console.log(`\nWrote ${BASELINE_PATH}`)
    return
  }
  if (args.has('--check')) {
    const baseline = readBaseline()
    printTable(inv, baseline)
    const { reappeared, grew, retirable } = compareToBaseline(inv, baseline)
    const list = (items: Array<string>) =>
      items.map((i) => `  - ${i}`).join('\n')
    if (grew.length) {
      console.log(
        `\nAbove the baseline (reported, not fatal):\n${list(grew)}\n` +
          'The core API refactor is removing these; prefer the new API in new code.',
      )
    }
    if (retirable.length) {
      console.log(
        `\nNo non-test uses left:\n${list(retirable)}\n` +
          'Retire them with `pnpm dialects:update` so they cannot come back.',
      )
    }
    if (reappeared.length) {
      console.error(
        `\nRetired markers are back in non-test code:\n${list(reappeared)}\n` +
          'These were removed by the core API refactor; use the new API instead.',
      )
      process.exit(1)
    }
    return
  }
  printTable(inv)
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await main()
}
