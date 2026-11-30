/**
 * Ingest a docs directory into a TanStack CMS export — READ-ONLY.
 *
 *   node scripts/ingest-docs.mjs <docs-dir> [out-dir]
 *   DOCS_DIR=<docs-dir> node scripts/ingest-docs.mjs
 *
 * It walks the tree, parses each Markdown/MDX file's frontmatter + body,
 * derives nav placement with the precedence config.json → frontmatter →
 * directory, checks every internal link / anchor / asset, and writes three
 * artifacts to <out-dir> (default ./.ingest):
 *
 *   cms-export.json     a tanstack-cms-export v1 of one `page` per file,
 *                       loaded with `tanstack-cms import`
 *   nav.json            the authoritative sidebar tree (config-first), so the
 *                       preview renders the real sections, not slug-segment
 *                       guesses
 *   ingest-report.json  summary + per-file issue list, and a checksum of the
 *                       source tree so a guard can prove nothing was written
 *
 * The source directory is only ever read. Nothing is written back to it.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { parseDoc } from './read-frontmatter.mjs'

const CMS_EXPORT_FORMAT = 'tanstack-cms-export'
const CMS_EXPORT_VERSION = 1

// ---------------------------------------------------------------------------
// args
// ---------------------------------------------------------------------------
const docsDir = path.resolve(process.argv[2] || process.env.DOCS_DIR || '')
const outDir = path.resolve(
  process.argv[3] ||
    process.env.DOCS_PREVIEW_OUT ||
    path.join(process.cwd(), '.ingest'),
)
if (!process.argv[2] && !process.env.DOCS_DIR) {
  console.error('ingest-docs: pass a docs directory (argv or DOCS_DIR).')
  process.exit(1)
}
if (!existsSync(docsDir) || !statSync(docsDir).isDirectory()) {
  console.error(`ingest-docs: not a directory: ${docsDir}`)
  process.exit(1)
}

// ---------------------------------------------------------------------------
// fs helpers
// ---------------------------------------------------------------------------
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.vitepress',
  'dist',
  'build',
])

/** Every file under `dir`, recursively, as absolute paths. */
function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, acc)
    else if (entry.isFile()) acc.push(abs)
  }
  return acc
}

const allFiles = walk(docsDir)
const mdFiles = allFiles
  .filter((f) => /\.mdx?$/i.test(f))
  .sort((a, b) => a.localeCompare(b))
const assetFiles = new Set(
  allFiles.map((f) => path.relative(docsDir, f).replace(/\\/g, '/')),
)

// ---------------------------------------------------------------------------
// slug + anchor helpers
// ---------------------------------------------------------------------------
/** A docs file's slug: path minus extension, `index` collapsed to its dir. */
function toSlug(relPath) {
  let s = relPath.replace(/\\/g, '/').replace(/\.mdx?$/i, '')
  s = s.replace(/\/index$/i, '')
  if (s === 'index' || s === '') return '/'
  return s
}

/** A stable document id from a slug. */
function toId(slug) {
  if (slug === '/') return 'index'
  return slug
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
}

/**
 * GitHub-style heading anchor: lowercase, drop punctuation except word chars /
 * spaces / hyphens, then replace each whitespace char with a hyphen. GitHub
 * does NOT collapse consecutive hyphens, so "Splat / Catch-all" → removing the
 * slash leaves two spaces → "splat--catch-all".
 */
function headingAnchor(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s/g, '-')
}

/** Remove fenced code blocks only (a `#` inside one is not a heading). */
function stripFences(body) {
  return body.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '')
}

/** Remove fenced + inline code, so links inside code aren't scanned. */
function stripCode(body) {
  return stripFences(body).replace(/`[^`\n]*`/g, '')
}

function firstH1(body) {
  const m = /^#\s+(.+)$/m.exec(stripFences(body))
  return m ? m[1].trim() : undefined
}

function headingAnchors(body) {
  // Headings keep their inline-code text in the anchor (GitHub behaviour), so
  // strip fences but NOT inline code here.
  const anchors = new Set()
  const re = /^#{1,6}\s+(.+?)\s*#*$/gm
  let m
  const clean = stripFences(body)
  while ((m = re.exec(clean))) anchors.add(headingAnchor(m[1]))
  return anchors
}

const FRAMEWORKS = ['react', 'solid', 'vue', 'svelte', 'angular', 'lit']
/** Framework variants a file targets, from a `framework/<fw>/` path segment. */
function frameworksOf(relPath) {
  const m = /(?:^|\/)framework\/([^/]+)\//i.exec(relPath.replace(/\\/g, '/'))
  return m && FRAMEWORKS.includes(m[1].toLowerCase())
    ? [m[1].toLowerCase()]
    : []
}

// ---------------------------------------------------------------------------
// config.json nav (precedence #1)
// ---------------------------------------------------------------------------
/** { slug -> { section, label, order, navSource:'config' } } and config targets. */
function readConfigNav() {
  const bySlug = new Map()
  const sections = [] // ordered [{ label, slugs: [slug...] }]
  const targets = [] // every `to` the config references
  const configFile = path.join(docsDir, 'config.json')
  if (!existsSync(configFile))
    return { bySlug, sections, targets, present: false }
  let config
  try {
    config = JSON.parse(readFileSync(configFile, 'utf8'))
  } catch {
    return { bySlug, sections, targets, present: false, parseError: true }
  }
  let order = 0
  for (const section of config.sections ?? []) {
    const label = String(section.label ?? 'Docs')
    const slugs = []
    const addChild = (child) => {
      if (child.to != null) {
        const slug = `/${String(child.to).replace(/^\/+/, '')}`.replace(
          /^\/\//,
          '/',
        )
        const norm = slug === '/' ? '/' : slug.replace(/^\//, '')
        targets.push(norm)
        if (!bySlug.has(norm)) {
          bySlug.set(norm, {
            section: label,
            label: child.label != null ? String(child.label) : undefined,
            order: order++,
            navSource: 'config',
          })
          slugs.push(norm)
        }
      }
      for (const c of child.children ?? []) addChild(c)
    }
    for (const child of section.children ?? []) addChild(child)
    // Per-framework children (often external example links; kept as targets).
    for (const fw of section.frameworks ?? [])
      for (const child of fw.children ?? []) addChild(child)
    sections.push({ label, slugs })
  }
  return { bySlug, sections, targets, present: true }
}

const configNav = readConfigNav()

// ---------------------------------------------------------------------------
// pass 1 — parse every file into a page record
// ---------------------------------------------------------------------------
// Severity by kind: `error` blocks a clean ingest, `warning` is a real defect
// in the corpus worth a maintainer's attention, `info` is a placement note.
const SEVERITY = {
  'unparseable-frontmatter': 'error',
  'duplicate-slug': 'warning',
  'broken-internal-link': 'warning',
  'broken-anchor': 'warning',
  'missing-asset': 'warning',
  'nav-target-missing': 'warning',
  'unknown-mdx-component': 'info',
  'nav-from-directory': 'info',
  'nav-not-in-config': 'info',
  'nav-target-example': 'info',
}

const issues = []
function addIssue(file, location, kind, reason, message) {
  issues.push({
    file,
    location,
    kind,
    severity: SEVERITY[kind] ?? 'info',
    reason,
    message,
  })
}

const pages = []
const slugSet = new Set()
const anchorsBySlug = new Map()

for (const abs of mdFiles) {
  const relPath = path.relative(docsDir, abs).replace(/\\/g, '/')
  const raw = readFileSync(abs, 'utf8')
  const parsed = parseDoc(raw)
  if (parsed.frontmatterError) {
    addIssue(
      relPath,
      'frontmatter',
      'unparseable-frontmatter',
      parsed.frontmatterError,
      `Frontmatter could not be parsed: ${parsed.frontmatterError}. Treated as body-only.`,
    )
  }
  const data = parsed.data ?? {}
  const body = parsed.body ?? ''
  const slug = toSlug(relPath)
  const title =
    (typeof data.title === 'string' && data.title) ||
    firstH1(body) ||
    (slug === '/' ? 'Overview' : slug.split('/').pop())

  // nav precedence: config → frontmatter → directory
  const topDir = slug === '/' ? '' : slug.split('/')[0]
  const prettyTop = topDir
    ? topDir.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    : 'Overview'
  let section
  let sidebarOrder
  let sidebarLabel
  let navSource
  const fromConfig = configNav.bySlug.get(slug)
  const fmOrder =
    typeof data.order === 'number'
      ? data.order
      : data.sidebar && typeof data.sidebar.order === 'number'
        ? data.sidebar.order
        : undefined
  const fmLabel =
    (typeof data.sidebar?.label === 'string' && data.sidebar.label) || undefined
  if (fromConfig) {
    section = fromConfig.section
    sidebarOrder = fromConfig.order
    sidebarLabel = fromConfig.label ?? fmLabel ?? title
    navSource = 'config'
  } else if (fmOrder !== undefined || fmLabel) {
    section = prettyTop
    sidebarOrder = fmOrder ?? 9000
    sidebarLabel = fmLabel ?? title
    navSource = 'frontmatter'
    if (configNav.present)
      addIssue(
        relPath,
        'nav',
        'nav-not-in-config',
        `slug ${slug} is absent from config.json`,
        `Page is not in config.json; placed from frontmatter under "${section}". Nav precedence resolved to frontmatter.`,
      )
  } else {
    section = prettyTop
    sidebarOrder = 9000
    sidebarLabel = title
    navSource = slug === '/' ? 'config' : 'directory'
    if (configNav.present && slug !== '/')
      addIssue(
        relPath,
        'nav',
        'nav-from-directory',
        `slug ${slug} is absent from config.json and has no frontmatter order`,
        `Page placed from directory structure under "${section}" (lowest precedence). Add it to config.json to order it.`,
      )
  }

  const page = {
    id: toId(slug),
    slug,
    title,
    description:
      typeof data.description === 'string' ? data.description : undefined,
    section,
    sidebarLabel,
    sidebarOrder,
    framework: frameworksOf(relPath),
    sourcePath: relPath,
    navSource,
    body,
  }
  if (slugSet.has(slug)) {
    addIssue(
      relPath,
      'slug',
      'duplicate-slug',
      `two files resolve to slug ${slug}`,
      `Duplicate slug ${slug}; the later file overwrites the earlier in the preview.`,
    )
  }
  pages.push(page)
  slugSet.add(slug)
  anchorsBySlug.set(slug, headingAnchors(body))
}

// ---------------------------------------------------------------------------
// pass 2 — link / anchor / asset checks
// ---------------------------------------------------------------------------
const LINK_RE = /(!?)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
let linksChecked = 0
let assetsReferenced = 0

/** Resolve a relative target against a page's directory into a doc slug. */
function resolveSlug(fromSlug, target) {
  const fromDir = fromSlug === '/' ? '' : path.posix.dirname(fromSlug)
  let p = target.replace(/\.mdx?$/i, '').replace(/\/index$/i, '')
  p = path.posix.normalize(path.posix.join(fromDir, p))
  p = p.replace(/^\.\//, '').replace(/\/$/, '')
  if (p === '.' || p === '' || p === 'index') return '/'
  return p
}

/** Resolve a relative asset path against a page's directory, to a repo-rel path. */
function resolveAsset(fromSlugPath, target) {
  const fromDir = path.posix.dirname(fromSlugPath)
  return path.posix
    .normalize(path.posix.join(fromDir, target))
    .replace(/^\.\//, '')
}

for (const page of pages) {
  const clean = stripCode(page.body)
  let m
  LINK_RE.lastIndex = 0
  while ((m = LINK_RE.exec(clean))) {
    const isImage = m[1] === '!'
    const rawTarget = m[2]
    if (/^(https?:|mailto:|tel:|data:)/i.test(rawTarget)) continue // external
    const [targetPath, anchor] = rawTarget.split('#')

    if (isImage) {
      if (!targetPath) continue
      assetsReferenced++
      const assetRel = resolveAsset(page.sourcePath, targetPath)
      if (!assetFiles.has(assetRel)) {
        addIssue(
          page.sourcePath,
          `image ${rawTarget}`,
          'missing-asset',
          `asset ${assetRel} not found on disk`,
          `Image "${rawTarget}" points to a missing asset (${assetRel}).`,
        )
      }
      continue
    }

    if (!targetPath) {
      // pure in-page anchor: #section
      linksChecked++
      if (anchor && !anchorsBySlug.get(page.slug).has(anchor))
        addIssue(
          page.sourcePath,
          `link #${anchor}`,
          'broken-anchor',
          `no heading "#${anchor}" on this page`,
          `In-page link "#${anchor}" does not match any heading on the page.`,
        )
      continue
    }

    linksChecked++
    const targetSlug = resolveSlug(page.slug, targetPath)
    if (!slugSet.has(targetSlug)) {
      addIssue(
        page.sourcePath,
        `link ${rawTarget}`,
        'broken-internal-link',
        `no page for slug ${targetSlug}`,
        `Internal link "${rawTarget}" resolves to ${targetSlug}, which is not a page in the corpus.`,
      )
    } else if (anchor) {
      const anchors = anchorsBySlug.get(targetSlug)
      if (anchors && !anchors.has(anchor))
        addIssue(
          page.sourcePath,
          `link ${rawTarget}`,
          'broken-anchor',
          `page ${targetSlug} has no heading "#${anchor}"`,
          `Internal link "${rawTarget}" points to anchor #${anchor}, which is not a heading on ${targetSlug}.`,
        )
    }
  }

  // unknown MDX components (rare in .md; flag the component names)
  const mdxMatches = clean.match(/<([A-Z][A-Za-z0-9]*)[\s/>]/g)
  if (mdxMatches) {
    const names = [...new Set(mdxMatches.map((s) => s.replace(/[<\s/>]/g, '')))]
    addIssue(
      page.sourcePath,
      'body',
      'unknown-mdx-component',
      `components: ${names.join(', ')}`,
      `Uses MDX component(s) ${names.join(', ')}; rendered as opaque passthrough (not mapped to a block).`,
    )
  }
}

// config targets that have no local page (external examples vs. genuine gaps)
for (const target of new Set(configNav.targets)) {
  if (slugSet.has(target)) continue
  const isExample = /(^|\/)framework\/[^/]+\/examples\//.test(target)
  addIssue(
    'config.json',
    `nav → ${target}`,
    isExample ? 'nav-target-example' : 'nav-target-missing',
    `config target ${target} has no local .md file`,
    isExample
      ? `config.json nav entry "${target}" is an external framework example (no local page) — informational.`
      : `config.json nav entry "${target}" points to a page that was not found in the corpus.`,
  )
}

// ---------------------------------------------------------------------------
// source checksum (read-only guard)
// ---------------------------------------------------------------------------
function sourceChecksum() {
  const h = createHash('sha256')
  for (const abs of allFiles.slice().sort()) {
    const rel = path.relative(docsDir, abs).replace(/\\/g, '/')
    h.update(rel)
    h.update('\0')
    h.update(readFileSync(abs))
    h.update('\0')
  }
  return `sha256:${h.digest('hex')}`
}

// ---------------------------------------------------------------------------
// emit
// ---------------------------------------------------------------------------
mkdirSync(outDir, { recursive: true })
const exportedAt = new Date().toISOString()

const documents = pages.map((p) => ({
  collection: 'page',
  id: p.id,
  doc: {
    title: p.title,
    ...(p.description ? { description: p.description } : {}),
    slug: p.slug,
    sidebarLabel: p.sidebarLabel,
    sidebarOrder: p.sidebarOrder,
    section: p.section,
    framework: p.framework,
    sourcePath: p.sourcePath,
    navSource: p.navSource,
    blocks: [{ _type: 'richText', markdown: p.body }],
    published: true,
  },
}))

writeFileSync(
  path.join(outDir, 'cms-export.json'),
  `${JSON.stringify({ format: CMS_EXPORT_FORMAT, version: CMS_EXPORT_VERSION, exportedAt, documents }, null, 2)}\n`,
)

// nav.json — config order first, then a section per leftover top-dir.
const navSections = []
const placed = new Set()
const pageBySlug = new Map(pages.map((p) => [p.slug, p]))
if (configNav.present) {
  for (const sec of configNav.sections) {
    const navPages = []
    for (const slug of sec.slugs) {
      const pg = pageBySlug.get(slug)
      if (!pg) continue
      placed.add(slug)
      navPages.push({
        slug,
        title: pg.title,
        label: pg.sidebarLabel,
        framework: pg.framework,
      })
    }
    if (navPages.length) navSections.push({ label: sec.label, pages: navPages })
  }
}
const leftover = pages.filter((p) => !placed.has(p.slug))
const bySection = new Map()
for (const p of leftover.sort(
  (a, b) => a.sidebarOrder - b.sidebarOrder || a.slug.localeCompare(b.slug),
)) {
  const list = bySection.get(p.section) ?? []
  list.push({
    slug: p.slug,
    title: p.title,
    label: p.sidebarLabel,
    framework: p.framework,
  })
  bySection.set(p.section, list)
}
for (const [label, navPages] of bySection)
  navSections.push({ label, pages: navPages })

writeFileSync(
  path.join(outDir, 'nav.json'),
  `${JSON.stringify({ generatedAt: exportedAt, docsDir, sections: navSections }, null, 2)}\n`,
)

// ingest-report.json
const issuesByKind = {}
for (const i of issues) issuesByKind[i.kind] = (issuesByKind[i.kind] ?? 0) + 1
const issuesBySeverity = { error: 0, warning: 0, info: 0 }
for (const i of issues) issuesBySeverity[i.severity] += 1
const navSourceCounts = {}
for (const p of pages)
  navSourceCounts[p.navSource] = (navSourceCounts[p.navSource] ?? 0) + 1

const report = {
  generatedAt: exportedAt,
  docsDir,
  sourceChecksum: sourceChecksum(),
  summary: {
    pages: pages.length,
    sections: navSections.length,
    assetsReferenced,
    linksChecked,
    filesScanned: mdFiles.length,
    configJson: configNav.present,
    navSource: navSourceCounts,
    issues: issues.length,
    issuesBySeverity,
    issuesByKind,
  },
  issues,
}
writeFileSync(
  path.join(outDir, 'ingest-report.json'),
  `${JSON.stringify(report, null, 2)}\n`,
)

// ---------------------------------------------------------------------------
// console summary
// ---------------------------------------------------------------------------
console.log(`ingest-docs: ${docsDir}`)
console.log(`  pages:        ${pages.length} (from ${mdFiles.length} files)`)
console.log(
  `  sections:     ${navSections.length}${configNav.present ? ' (config.json)' : ' (derived)'}`,
)
console.log(`  links:        ${linksChecked} checked`)
console.log(`  assets:       ${assetsReferenced} referenced`)
console.log(`  nav source:   ${JSON.stringify(navSourceCounts)}`)
console.log(
  `  issues:       ${issues.length} — ${issuesBySeverity.error} error, ${issuesBySeverity.warning} warning, ${issuesBySeverity.info} info`,
)
console.log(`                ${JSON.stringify(issuesByKind)}`)
console.log(
  `  → ${path.relative(process.cwd(), outDir)}/{cms-export,nav,ingest-report}.json`,
)
