import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, resolve } from 'node:path'
import { glob } from 'tinyglobby'

type SeamId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8'
type EntryKind = 'class' | 'mode' | 'reference'
type Audience = 'developer' | 'smb-non-dev' | 'both'
type EntryStatus = 'planned' | 'spec' | 'building' | 'exists'

export interface CatalogEntry {
  id: string
  class: {
    row: number
    kind: EntryKind
    name: string
  }
  audience: Audience
  useWhen: Array<string>
  doNotUseWhen: Array<string>
  demonstrates: {
    stressCells: Array<string>
    seams: Array<SeamId>
  }
  requires: Array<string>
  scopeIn: Array<string>
  scopeOut: Array<string>
  banner: boolean
  bannerApp: string | null
  bannerDepth: string | null
  scopeProvenance: Record<string, string>
  status: EntryStatus
  path: string
}

export interface StarterCatalog {
  $schema: string
  version: number
  entries: Array<CatalogEntry>
}

const VALID_SEAMS = new Set<string>([
  'S1',
  'S2',
  'S3',
  'S4',
  'S5',
  'S6',
  'S7',
  'S8',
])
const VALID_KINDS = new Set<string>(['class', 'mode', 'reference'])
const VALID_AUDIENCES = new Set<string>(['developer', 'smb-non-dev', 'both'])
const VALID_STATUSES = new Set<string>([
  'planned',
  'spec',
  'building',
  'exists',
])
const RESERVED_BANNER_IDS = new Set<string>(['prm', 'data'])
const EXPECTED_ENTRY_KEYS = [
  'id',
  'class',
  'audience',
  'useWhen',
  'doNotUseWhen',
  'demonstrates',
  'requires',
  'scopeIn',
  'scopeOut',
  'banner',
  'bannerApp',
  'bannerDepth',
  'scopeProvenance',
  'status',
  'path',
]

const TABLE_START_MARKER = '<!-- STARTERS_TABLE_START -->'
const TABLE_END_MARKER = '<!-- STARTERS_TABLE_END -->'

const errors: Array<string> = []

function fail(msg: string) {
  errors.push(msg)
}

function isNonEmptyStringArray(value: unknown): value is Array<string> {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === 'string' && item.trim().length > 0)
  )
}

function validateEntryShape(raw: unknown, index: number): raw is CatalogEntry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(`entries[${index}]: must be an object`)
    return false
  }
  const obj = raw as Record<string, unknown>
  for (const key of EXPECTED_ENTRY_KEYS) {
    if (!(key in obj)) {
      fail(`entries[${index}]: missing required field "${key}"`)
    }
  }
  for (const key of Object.keys(obj)) {
    if (!EXPECTED_ENTRY_KEYS.includes(key)) {
      fail(`entries[${index}]: unexpected field "${key}"`)
    }
  }

  const id = typeof obj.id === 'string' ? obj.id : `entries[${index}]`
  if (typeof obj.id !== 'string' || !/^[a-z0-9-]+$/.test(obj.id)) {
    fail(`${id}: "id" must be a kebab-case string`)
  }

  const cls = obj.class as Record<string, unknown> | undefined
  if (!cls || typeof cls !== 'object') {
    fail(`${id}: "class" must be an object`)
  } else {
    if (
      typeof cls.row !== 'number' ||
      !Number.isInteger(cls.row) ||
      cls.row < 1 ||
      cls.row > 14
    ) {
      fail(`${id}: "class.row" must be an integer between 1 and 14`)
    }
    if (typeof cls.kind !== 'string' || !VALID_KINDS.has(cls.kind)) {
      fail(`${id}: "class.kind" must be one of class | mode | reference`)
    }
    if (typeof cls.name !== 'string' || cls.name.trim().length === 0) {
      fail(`${id}: "class.name" must be a non-empty string`)
    }
  }

  if (typeof obj.audience !== 'string' || !VALID_AUDIENCES.has(obj.audience)) {
    fail(`${id}: "audience" must be developer | smb-non-dev | both`)
  }
  if (!isNonEmptyStringArray(obj.useWhen)) {
    fail(`${id}: "useWhen" must be a non-empty string array`)
  }
  if (!isNonEmptyStringArray(obj.doNotUseWhen)) {
    fail(`${id}: "doNotUseWhen" must be a non-empty string array`)
  }

  const dem = obj.demonstrates as Record<string, unknown> | undefined
  if (!dem || typeof dem !== 'object') {
    fail(`${id}: "demonstrates" must be an object`)
  } else {
    if (!isNonEmptyStringArray(dem.stressCells)) {
      fail(`${id}: "demonstrates.stressCells" must be a non-empty string array`)
    }
    if (
      !Array.isArray(dem.seams) ||
      dem.seams.length === 0 ||
      !dem.seams.every((s) => typeof s === 'string' && VALID_SEAMS.has(s))
    ) {
      fail(`${id}: "demonstrates.seams" must be a non-empty array of S1..S8`)
    }
  }

  if (!isNonEmptyStringArray(obj.requires)) {
    fail(`${id}: "requires" must be a non-empty string array`)
  }
  if (!isNonEmptyStringArray(obj.scopeIn)) {
    fail(`${id}: "scopeIn" must be a non-empty string array`)
  }
  if (!isNonEmptyStringArray(obj.scopeOut)) {
    fail(`${id}: "scopeOut" must be a non-empty string array`)
  }
  if (typeof obj.banner !== 'boolean') {
    fail(`${id}: "banner" must be a boolean`)
  }
  if (obj.banner) {
    if (
      typeof obj.bannerApp !== 'string' ||
      obj.bannerApp.trim().length === 0
    ) {
      fail(`${id}: "bannerApp" must be a non-empty string when banner is true`)
    }
    if (
      typeof obj.bannerDepth !== 'string' ||
      obj.bannerDepth.trim().length === 0
    ) {
      fail(
        `${id}: "bannerDepth" must be a non-empty string when banner is true`,
      )
    }
  } else {
    if (obj.bannerApp !== null || obj.bannerDepth !== null) {
      fail(
        `${id}: "bannerApp" and "bannerDepth" must be null when banner is false`,
      )
    }
  }

  if (
    !obj.scopeProvenance ||
    typeof obj.scopeProvenance !== 'object' ||
    Array.isArray(obj.scopeProvenance)
  ) {
    fail(`${id}: "scopeProvenance" must be an object`)
  } else {
    for (const [k, v] of Object.entries(
      obj.scopeProvenance as Record<string, unknown>,
    )) {
      if (typeof v !== 'string' || v.trim().length === 0) {
        fail(`${id}: "scopeProvenance.${k}" must be a non-empty string`)
      }
    }
  }

  if (typeof obj.status !== 'string' || !VALID_STATUSES.has(obj.status)) {
    fail(`${id}: "status" must be planned | spec | building | exists`)
  }
  if (typeof obj.path !== 'string' || obj.path.trim().length === 0) {
    fail(`${id}: "path" must be a non-empty string`)
  }

  return true
}

export function generateStartersTable(entries: Array<CatalogEntry>): string {
  const starterEntries = entries
    .filter((e) => e.class.kind !== 'reference')
    .sort((a, b) => a.class.row - b.class.row)
  const referenceEntries = entries
    .filter((e) => e.class.kind === 'reference')
    .sort((a, b) => a.class.row - b.class.row)

  const lines: Array<string> = [
    '| Row | ID | Kind | Class / Mode | Primary Use-When | Status | Path |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ]

  for (const entry of starterEntries) {
    const primaryUse = entry.useWhen[0] ?? ''
    const relPath = entry.path.startsWith('starters/')
      ? `./${entry.path.slice('starters/'.length)}`
      : `../${entry.path}`
    lines.push(
      `| #${entry.class.row} | \`${entry.id}\` | ${entry.class.kind} | ${entry.class.name} | ${primaryUse} | \`${entry.status}\` | [\`${entry.path}\`](${relPath}) |`,
    )
  }

  if (referenceEntries.length > 0) {
    lines.push('')
    lines.push('### Banner reference apps (read for patterns, never clone)')
    lines.push('')
    lines.push(
      '| Class | Banner ID | Name | Starter to use instead | Status | Path |',
    )
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const ref of referenceEntries) {
      const matchingStarter = starterEntries.find(
        (s) => s.class.row === ref.class.row,
      )
      const starterId = matchingStarter ? `\`${matchingStarter.id}\`` : '—'
      lines.push(
        `| #${ref.class.row} | \`${ref.id}\` | ${ref.class.name} | ${starterId} | \`${ref.status}\` | [\`${ref.path}\`](../${ref.path}) |`,
      )
    }
  }

  return lines.join('\n')
}

/**
 * `pnpm format` (oxfmt) pads table cells and separator rows, so compare
 * tables with cell padding stripped.
 */
export function normalizeMarkdownTable(table: string): string {
  return table
    .trim()
    .split('\n')
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('|')) return trimmed
      return trimmed
        .split('|')
        .map((cell) => cell.trim().replace(/^-{3,}$/, '---'))
        .join('|')
    })
    .join('\n')
}

const STARTER_ARCH_SNAPSHOT: Record<
  string,
  {
    title: string
    auth: string
    rendering: string
    tenancy: string
    transports: string
    agents: string
  }
> = {
  'headless-api': {
    title: 'Headless API',
    auth: 'per-agent actors + token auth',
    rendering: 'none',
    tenancy: 'single',
    transports: 'REST, typed client, MCP',
    agents: 'none (external MCP callers)',
  },
  'admin-only': {
    title: 'Admin-Only CMS',
    auth: 'staff only',
    rendering: 'none (canned admin only)',
    tenancy: 'single',
    transports: 'REST, typed client',
    agents: '/agent',
  },
  'existing-app': {
    title: 'Existing App Adds CMS',
    auth: 'staff (reusing host session)',
    rendering: 'bespoke app shell + embedded CMS routes',
    tenancy: 'single',
    transports: 'REST, typed client, MCP',
    agents: '/ask, /agent',
  },
  'themed-smb-site': {
    title: 'Themed SMB Site',
    auth: 'staff only',
    rendering: 'themed public',
    tenancy: 'single',
    transports: 'REST, typed client',
    agents: '/agent',
  },
  'editorial-publication': {
    title: 'Editorial Publication',
    auth: 'staff + member',
    rendering: 'themed public',
    tenancy: 'single',
    transports: 'REST, typed client',
    agents: '/agent',
  },
  'documentation-kb': {
    title: 'Documentation & Knowledge Base',
    auth: 'staff only',
    rendering: 'themed public (versioned docs hierarchy)',
    tenancy: 'single',
    transports: 'REST, typed client, MCP',
    agents: '/ask',
  },
  'ecommerce-storefront': {
    title: 'E-Commerce Storefront',
    auth: 'staff + customer',
    rendering: 'themed public + bespoke cart/checkout shell',
    tenancy: 'single',
    transports: 'REST, typed client, MCP',
    agents: '/ask',
  },
  'multi-tenant-fleet': {
    title: 'Multi-Tenant Fleet',
    auth: 'tenant-scoped (super-admin + tenant-admin)',
    rendering: 'themed public (per-tenant)',
    tenancy: 'multi',
    transports: 'REST, typed client, MCP',
    agents: 'none',
  },
  'contact-cards': {
    title: 'Contact Cards',
    auth: 'staff + per-agent actors',
    rendering: 'bespoke app shell',
    tenancy: 'single',
    transports: 'REST, typed client, MCP',
    agents: '/ask, /agent',
  },
  'team-ops': {
    title: 'Team Ops',
    auth: 'staff (multi-user field-level RBAC)',
    rendering: 'bespoke app shell (no public surface)',
    tenancy: 'single',
    transports: 'REST, typed client',
    agents: '/agent',
  },
  'runtime-tables': {
    title: 'Runtime Tables',
    auth: 'staff + per-agent actors',
    rendering: 'generated views',
    tenancy: 'single',
    transports: 'REST, typed client, MCP',
    agents: '/ask, /agent, events & Snippets',
  },
  'directory-listings': {
    title: 'Directory Listings',
    auth: 'staff + external listing submitter',
    rendering: 'themed public + faceted search homepage',
    tenancy: 'single',
    transports: 'REST, typed client',
    agents: 'none',
  },
  'membership-course': {
    title: 'Membership & Course',
    auth: 'staff + enrolled member',
    rendering: 'themed public + member course shell',
    tenancy: 'single',
    transports: 'REST, typed client',
    agents: 'none',
  },
}

export function renderStarterReadme(entry: CatalogEntry): string {
  const snap = STARTER_ARCH_SNAPSHOT[entry.id] ?? {
    title: entry.id,
    auth: 'staff only',
    rendering: 'themed public',
    tenancy: 'single',
    transports: 'REST, typed client',
    agents: 'none',
  }
  const bannerLine = entry.banner
    ? `${entry.bannerApp} — reference only, do not clone as a starting point`
    : 'none'
  const useWhenBullets = entry.useWhen.map((u) => `- ${u}`).join('\n')
  const doNotUseWhenBullets = entry.doNotUseWhen.map((d) => `- ${d}`).join('\n')
  const scopeInBullets = entry.scopeIn.map((s) => `- ${s}`).join('\n')
  const scopeOutBullets = entry.scopeOut.map((s) => `- ${s}`).join('\n')
  const requiresBullets = entry.requires.map((r) => `- ${r}`).join('\n')
  const pkgPath = resolve(entry.path.replace(/\/$/, ''), 'package.json')
  const hasPkg = existsSync(pkgPath)

  const runItSection =
    entry.status === 'exists' || hasPkg
      ? [
          '```bash',
          'pnpm install',
          `pnpm --filter starter-${entry.id} dev`,
          '```',
        ].join('\n')
      : `Status is \`${entry.status}\`. This starter directory is scaffolded in the catalog and will gain runnable scripts when its implementation phase lands.`

  const acceptanceSection =
    entry.status === 'exists' || hasPkg
      ? [
          `Acceptance instance for seams: ${entry.demonstrates.seams.map((s) => `\`${s}\``).join(', ')}.`,
          '',
          '```bash',
          `pnpm --filter starter-${entry.id} test:starter`,
          '```',
        ].join('\n')
      : `Acceptance instance for seams: ${entry.demonstrates.seams.map((s) => `\`${s}\``).join(', ')}. Seam tests run when this starter reaches \`exists\` status.`

  const fullProductSection = entry.banner
    ? [
        '## If you are building the full product',
        '',
        entry.bannerDepth ?? '',
      ].join('\n')
    : [
        '## If you are building the full product',
        '',
        'Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).',
      ].join('\n')

  return [
    `# ${snap.title} — ${entry.class.name} (class #${entry.class.row})`,
    '',
    `**Catalog id:** \`${entry.id}\` · **Status:** ${entry.status} · **Audience:** ${entry.audience}`,
    `**Banner app for this class:** ${bannerLine}`,
    '',
    '## Use this when *(from catalog: useWhen)*',
    '',
    useWhenBullets,
    '',
    '## Do not use this when *(from catalog: doNotUseWhen)*',
    '',
    doNotUseWhenBullets,
    '',
    '## What this starter proves',
    '',
    `- Seams: ${entry.demonstrates.seams.map((s) => `\`${s}\``).join(', ')}`,
    `- Matrix stress cells: ${entry.demonstrates.stressCells.map((c) => `\`${c}\``).join(', ')}`,
    '',
    '## Architecture snapshot',
    '',
    `- Auth & actors: ${snap.auth}`,
    `- Rendering: ${snap.rendering}`,
    `- Tenancy: ${snap.tenancy}`,
    `- Transports used: ${snap.transports}`,
    `- Agent contracts used: ${snap.agents}`,
    '',
    '## Scope',
    '',
    '**In** *(from catalog: scopeIn)*',
    '',
    scopeInBullets,
    '',
    '**Deliberately out** *(from catalog: scopeOut)*',
    '',
    scopeOutBullets,
    '',
    '## Requires *(from catalog: requires)*',
    '',
    requiresBullets,
    '',
    '## Run it',
    '',
    runItSection,
    '',
    '## Acceptance tests',
    '',
    acceptanceSection,
    '',
    fullProductSection,
    '',
  ].join('\n')
}

function verifyStarterReadme(entry: CatalogEntry, readmePath: string) {
  const content = readFileSync(readmePath, 'utf8')
  const expectedIdMarker = `**Catalog id:** \`${entry.id}\``
  const expectedStatusMarker = `**Status:** ${entry.status}`
  const expectedAudienceMarker = `**Audience:** ${entry.audience}`

  if (!content.includes(expectedIdMarker)) {
    fail(
      `${readmePath}: missing or mismatched catalog id line (expected "${expectedIdMarker}")`,
    )
  }
  if (!content.includes(expectedStatusMarker)) {
    fail(
      `${readmePath}: missing or mismatched status line (expected "${expectedStatusMarker}")`,
    )
  }
  if (!content.includes(expectedAudienceMarker)) {
    fail(
      `${readmePath}: missing or mismatched audience line (expected "${expectedAudienceMarker}")`,
    )
  }

  const expectedBannerLine = entry.banner
    ? `**Banner app for this class:** ${entry.bannerApp} — reference only, do not clone as a starting point`
    : '**Banner app for this class:** none'
  if (!content.includes(expectedBannerLine)) {
    fail(
      `${readmePath}: missing or mismatched banner line (expected "${expectedBannerLine}")`,
    )
  }

  for (const item of entry.useWhen) {
    if (!content.includes(`- ${item}`)) {
      fail(`${readmePath}: missing useWhen bullet "- ${item}"`)
    }
  }
  for (const item of entry.doNotUseWhen) {
    if (!content.includes(`- ${item}`)) {
      fail(`${readmePath}: missing doNotUseWhen bullet "- ${item}"`)
    }
  }
  for (const item of entry.scopeIn) {
    if (!content.includes(`- ${item}`)) {
      fail(`${readmePath}: missing scopeIn bullet "- ${item}"`)
    }
  }
  for (const item of entry.scopeOut) {
    if (!content.includes(`- ${item}`)) {
      fail(`${readmePath}: missing scopeOut bullet "- ${item}"`)
    }
  }
  for (const item of entry.requires) {
    if (!content.includes(`- ${item}`)) {
      fail(`${readmePath}: missing requires bullet "- ${item}"`)
    }
  }
}

async function main() {
  const writeMode = process.argv.includes('--write')
  const catalogPath = resolve('starters/catalog.json')
  const schemaPath = resolve('starters/catalog.schema.json')

  if (!existsSync(schemaPath)) {
    fail('starters/catalog.schema.json does not exist')
  }
  if (!existsSync(catalogPath)) {
    fail('starters/catalog.json does not exist')
    reportAndExit()
    return
  }

  let catalog: StarterCatalog
  try {
    catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as StarterCatalog
  } catch (err) {
    fail(`starters/catalog.json is not valid JSON: ${String(err)}`)
    reportAndExit()
    return
  }

  if (catalog.version !== 1) {
    fail('starters/catalog.json: "version" must be 1')
  }
  if (!Array.isArray(catalog.entries)) {
    fail('starters/catalog.json: "entries" must be an array')
    reportAndExit()
    return
  }

  const seenIds = new Set<string>()
  const seenRows = new Set<number>()

  for (let i = 0; i < catalog.entries.length; i++) {
    const entry = catalog.entries[i]!
    if (!validateEntryShape(entry, i)) continue

    if (seenIds.has(entry.id)) {
      fail(`Duplicate catalog entry id "${entry.id}"`)
    }
    seenIds.add(entry.id)

    if (RESERVED_BANNER_IDS.has(entry.id) && entry.class.kind !== 'reference') {
      fail(
        `Entry "${entry.id}" uses a reserved banner name but class.kind is "${entry.class.kind}" (must be "reference")`,
      )
    }

    if (entry.class.kind !== 'reference') {
      if (seenRows.has(entry.class.row)) {
        fail(
          `Multiple non-reference entries claim class row ${entry.class.row}`,
        )
      }
      seenRows.add(entry.class.row)
    }

    const normalizedPath = entry.path.replace(/\/$/, '')
    const absPath = resolve(normalizedPath)
    if (writeMode && normalizedPath.startsWith('starters/')) {
      mkdirSync(absPath, { recursive: true })
      const readmePath = resolve(absPath, 'README.md')
      writeFileSync(readmePath, renderStarterReadme(entry), 'utf8')
    }
    if (!existsSync(absPath) || !statSync(absPath).isDirectory()) {
      fail(`Entry "${entry.id}": path "${entry.path}" does not exist on disk`)
      continue
    }

    if (normalizedPath.startsWith('starters/')) {
      const dirName = basename(normalizedPath)
      if (dirName !== entry.id) {
        fail(
          `Entry "${entry.id}": directory name "${dirName}" in path "${entry.path}" must equal id`,
        )
      }
      const readmePath = resolve(absPath, 'README.md')
      if (!existsSync(readmePath)) {
        fail(`Entry "${entry.id}": missing ${normalizedPath}/README.md`)
      } else {
        verifyStarterReadme(entry, readmePath)
      }
    }

    if (entry.class.kind === 'reference') {
      const scopePath = resolve(absPath, 'SCOPE.md')
      if (!existsSync(scopePath)) {
        fail(
          `Reference entry "${entry.id}": missing in-app scope provenance file at ${normalizedPath}/SCOPE.md`,
        )
      } else {
        const scopeText = readFileSync(scopePath, 'utf8')
        for (const key of Object.keys(entry.scopeProvenance)) {
          if (!scopeText.includes(key)) {
            fail(
              `${normalizedPath}/SCOPE.md: missing provenance key "${key}" from catalog entry "${entry.id}"`,
            )
          }
        }
      }
    }
  }

  for (let row = 1; row <= 14; row++) {
    if (!seenRows.has(row)) {
      fail(`Catalog is missing a starter or mode entry for row #${row}`)
    }
  }

  // Every directory under starters/ must have a catalog entry and a README.md
  const starterDirs = await glob('starters/*', {
    onlyDirectories: true,
  })
  for (const dir of starterDirs) {
    const dirName = basename(dir.replace(/\/$/, ''))
    if (!seenIds.has(dirName)) {
      fail(
        `Directory "starters/${dirName}" has no corresponding entry in starters/catalog.json`,
      )
    }
    const readmePath = resolve(dir, 'README.md')
    if (!existsSync(readmePath)) {
      fail(`Directory "starters/${dirName}" is missing a README.md`)
    }
  }

  // Verify starters/README.md table matches catalog.json
  const startersReadmePath = resolve('starters/README.md')
  if (!existsSync(startersReadmePath)) {
    fail('starters/README.md does not exist')
  } else {
    const readmeContent = readFileSync(startersReadmePath, 'utf8')
    const startIdx = readmeContent.indexOf(TABLE_START_MARKER)
    const endIdx = readmeContent.indexOf(TABLE_END_MARKER)
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
      fail(
        `starters/README.md must contain ${TABLE_START_MARKER} and ${TABLE_END_MARKER} markers`,
      )
    } else {
      const expectedTable = generateStartersTable(catalog.entries)
      const currentBetween = readmeContent
        .slice(startIdx + TABLE_START_MARKER.length, endIdx)
        .trim()
      if (
        normalizeMarkdownTable(currentBetween) !==
        normalizeMarkdownTable(expectedTable)
      ) {
        if (writeMode) {
          const updated =
            readmeContent.slice(0, startIdx + TABLE_START_MARKER.length) +
            '\n\n' +
            expectedTable +
            '\n\n' +
            readmeContent.slice(endIdx)
          writeFileSync(startersReadmePath, updated, 'utf8')
          console.log('Updated starter table in starters/README.md')
        } else {
          fail(
            'starters/README.md table is out of sync with starters/catalog.json (run `tsx scripts/verify-starters.ts --write` to update)',
          )
        }
      }
    }
  }

  verifySelectorDryRuns(catalog.entries)
  reportAndExit()
}

export interface SelectionSignals {
  request: string
  audience: Audience
  existingApp?: boolean
  multiTenant?: boolean
  onlyBackend?: boolean
  onlyAdmin?: boolean
  runtimeSchema?: boolean
  ecommerce?: boolean
  customUiIsProduct?: boolean
  wholeTeamOps?: boolean
  publicationWithMembersAndEmail?: boolean
  perMemberCourseProgress?: boolean
  strangerSubmissionsDirectory?: boolean
  versionedDocs?: boolean
  soloStaticBlog?: boolean
  overlayHeadless?: boolean
  overlayAdminOnly?: boolean
}

export interface SelectionResult {
  pick: CatalogEntry
  flowchartStep: string
  composedPatterns: Array<string>
  overlays: Array<string>
  isReadyToClone: boolean
  summaryMessage: string
}

export function selectStarterFromSignals(
  signals: SelectionSignals,
  entries: Array<CatalogEntry>,
): SelectionResult {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const composedPatterns: Array<string> = []
  let pickedId = 'themed-smb-site'
  let flowchartStep = 'Q13:No -> #4 themed-smb-site'

  if (signals.existingApp) {
    pickedId = 'existing-app'
    flowchartStep = 'Q1:Yes -> #3 existing-app'
    if (signals.versionedDocs) composedPatterns.push('documentation-kb')
    if (signals.soloStaticBlog) composedPatterns.push('personal-blog')
    if (signals.ecommerce) composedPatterns.push('ecommerce-storefront')
  } else if (signals.multiTenant) {
    pickedId = 'multi-tenant-fleet'
    flowchartStep = 'Q2:Yes -> #9 multi-tenant-fleet'
  } else if (signals.onlyBackend) {
    pickedId = 'headless-api'
    flowchartStep = 'Q3:Yes -> #1 headless-api'
  } else if (signals.onlyAdmin) {
    pickedId = 'admin-only'
    flowchartStep = 'Q4:Yes -> #2 admin-only'
  } else if (signals.runtimeSchema) {
    pickedId = 'runtime-tables'
    flowchartStep = 'Q5:Yes -> #12 runtime-tables'
  } else if (signals.ecommerce) {
    pickedId = 'ecommerce-storefront'
    flowchartStep = 'Q6:Yes -> #8 ecommerce-storefront'
  } else if (signals.customUiIsProduct) {
    if (signals.wholeTeamOps) {
      pickedId = 'team-ops'
      flowchartStep = 'Q7:Yes -> Q8:Yes -> #11 team-ops'
    } else {
      pickedId = 'contact-cards'
      flowchartStep = 'Q7:Yes -> Q8:No -> #10 contact-cards'
    }
  } else if (signals.publicationWithMembersAndEmail) {
    pickedId = 'editorial-publication'
    flowchartStep = 'Q7:No -> Q9:Yes -> #6 editorial-publication'
  } else if (signals.perMemberCourseProgress) {
    pickedId = 'membership-course'
    flowchartStep = 'Q9:No -> Q10:Yes -> #14 membership-course'
  } else if (signals.strangerSubmissionsDirectory) {
    pickedId = 'directory-listings'
    flowchartStep = 'Q10:No -> Q11:Yes -> #13 directory-listings'
  } else if (signals.versionedDocs) {
    pickedId = 'documentation-kb'
    flowchartStep = 'Q11:No -> Q12:Yes -> #7 documentation-kb'
  } else if (signals.soloStaticBlog) {
    pickedId = 'personal-blog'
    flowchartStep = 'Q12:No -> Q13:Yes -> #5 personal-blog'
  }

  const pick = byId.get(pickedId)
  if (!pick) {
    throw new Error(`Catalog is missing selected starter "${pickedId}"`)
  }
  if (pick.class.kind === 'reference') {
    throw new Error(`Selection landed on reference banner app "${pick.id}"`)
  }

  const overlays: Array<string> = []
  if (signals.overlayHeadless && pick.id !== 'headless-api') {
    overlays.push('headless-api')
  }
  if (signals.overlayAdminOnly && pick.id !== 'admin-only') {
    overlays.push('admin-only')
  }

  const isReadyToClone = pick.status === 'exists'
  const summaryMessage = isReadyToClone
    ? `Selected starter "${pick.id}" (${pick.path}) via ${flowchartStep}.`
    : `the right starter is ${pick.id}, and it does not exist yet (status: ${pick.status}) — this is a build task, not a starting point.`

  return {
    pick,
    flowchartStep,
    composedPatterns,
    overlays,
    isReadyToClone,
    summaryMessage,
  }
}

function verifySelectorDryRuns(entries: Array<CatalogEntry>) {
  const dryRuns: Array<{
    signals: SelectionSignals
    expectedId: string
    expectedStep: string
    expectedComposed?: Array<string>
  }> = [
    {
      signals: {
        request: 'add a help centre to our SaaS',
        audience: 'developer',
        existingApp: true,
        versionedDocs: true,
      },
      expectedId: 'existing-app',
      expectedStep: 'Q1:Yes -> #3 existing-app',
      expectedComposed: ['documentation-kb'],
    },
    {
      signals: {
        request: 'a paid newsletter',
        audience: 'both',
        publicationWithMembersAndEmail: true,
      },
      expectedId: 'editorial-publication',
      expectedStep: 'Q7:No -> Q9:Yes -> #6 editorial-publication',
    },
    {
      signals: {
        request: 'a CRM for my contacts',
        audience: 'developer',
        customUiIsProduct: true,
        wholeTeamOps: false,
        overlayHeadless: true,
      },
      expectedId: 'contact-cards',
      expectedStep: 'Q7:Yes -> Q8:No -> #10 contact-cards',
    },
  ]

  for (const run of dryRuns) {
    const res = selectStarterFromSignals(run.signals, entries)
    if (res.pick.id !== run.expectedId) {
      fail(
        `Selector dry-run "${run.signals.request}": expected "${run.expectedId}", got "${res.pick.id}"`,
      )
    }
    if (res.flowchartStep !== run.expectedStep) {
      fail(
        `Selector dry-run "${run.signals.request}": expected step "${run.expectedStep}", got "${res.flowchartStep}"`,
      )
    }
    if (
      run.expectedComposed &&
      JSON.stringify(res.composedPatterns) !==
        JSON.stringify(run.expectedComposed)
    ) {
      fail(
        `Selector dry-run "${run.signals.request}": expected composed patterns ${JSON.stringify(run.expectedComposed)}, got ${JSON.stringify(res.composedPatterns)}`,
      )
    }
  }
}

function reportAndExit() {
  if (errors.length > 0) {
    console.error('Starter catalog verification failed:')
    for (const err of errors) {
      console.error(`  - ${err}`)
    }
    process.exit(1)
  }
  console.log('Starter catalog verification passed.')
}

await main()
