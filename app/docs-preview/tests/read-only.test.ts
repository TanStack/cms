/**
 * The preview-mode contract: ingest is READ-ONLY, and the report is accurate.
 *
 * Runs the real ingest walker (as a subprocess) against a fixture corpus, and
 * checks that (1) the source tree's checksum is identical before and after,
 * and (2) the report catches the planted defects: a broken internal link, a
 * missing asset, a broken in-page anchor, and a page absent from config.json.
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixtureDir = path.join(here, 'fixtures', 'docs')
const script = path.join(here, '..', 'scripts', 'ingest-docs.mjs')

function walk(dir: string, acc: Array<string> = []): Array<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, acc)
    else if (entry.isFile()) acc.push(abs)
  }
  return acc
}

function treeChecksum(dir: string): string {
  const h = createHash('sha256')
  for (const abs of walk(dir).sort()) {
    h.update(path.relative(dir, abs))
    h.update('\0')
    h.update(readFileSync(abs))
    h.update('\0')
  }
  return h.digest('hex')
}

function runIngest() {
  const out = mkdtempSync(path.join(os.tmpdir(), 'docs-preview-ingest-'))
  const res = spawnSync(process.execPath, [script, fixtureDir, out], {
    encoding: 'utf8',
  })
  expect(res.status, res.stderr).toBe(0)
  const report = JSON.parse(
    readFileSync(path.join(out, 'ingest-report.json'), 'utf8'),
  )
  const cmsExport = JSON.parse(
    readFileSync(path.join(out, 'cms-export.json'), 'utf8'),
  )
  const nav = JSON.parse(readFileSync(path.join(out, 'nav.json'), 'utf8'))
  return { report, cmsExport, nav }
}

describe('preview-mode contract', () => {
  it('never writes to the source tree (checksum identical before/after)', () => {
    const before = treeChecksum(fixtureDir)
    const mtimeBefore = walk(fixtureDir).map((f) => statSync(f).mtimeMs)
    runIngest()
    const after = treeChecksum(fixtureDir)
    const mtimeAfter = walk(fixtureDir).map((f) => statSync(f).mtimeMs)
    expect(after).toBe(before)
    expect(mtimeAfter).toEqual(mtimeBefore)
  })

  it('ingests one page per file as a tanstack-cms-export', () => {
    const { cmsExport } = runIngest()
    expect(cmsExport.format).toBe('tanstack-cms-export')
    expect(cmsExport.documents).toHaveLength(3)
    for (const d of cmsExport.documents) {
      expect(d.collection).toBe('page')
      expect(typeof d.doc.slug).toBe('string')
      expect(d.doc.blocks[0]._type).toBe('richText')
      expect(typeof d.doc.blocks[0].markdown).toBe('string')
      expect(d.doc.published).toBe(true)
    }
  })

  it('builds the sidebar from config.json order', () => {
    const { nav } = runIngest()
    const start = nav.sections.find(
      (s: { label: string }) => s.label === 'Start',
    )
    expect(start).toBeTruthy()
    expect(start.pages.map((p: { slug: string }) => p.slug)).toEqual([
      'overview',
      'guide/intro',
    ])
  })

  it('reports the planted defects and nothing spurious', () => {
    const { report } = runIngest()
    expect(report.summary.pages).toBe(3)
    expect(report.summary.configJson).toBe(true)
    const kinds = report.issues.map((i: { kind: string }) => i.kind)
    expect(kinds).toContain('broken-internal-link') // ./guide/missing.md
    expect(kinds).toContain('missing-asset') // ./img/missing.png
    expect(kinds).toContain('broken-anchor') // #nope
    expect(kinds).toContain('nav-not-in-config') // advanced.md (frontmatter order)
    // The valid in-page anchor (#details) must NOT be flagged.
    const anchorIssues = report.issues.filter(
      (i: { kind: string; message: string }) =>
        i.kind === 'broken-anchor' && i.message.includes('#details'),
    )
    expect(anchorIssues).toHaveLength(0)
    expect(report.summary.issuesBySeverity.error).toBe(0)
  })

  it('records a source checksum for the read-only guard', () => {
    const { report } = runIngest()
    expect(report.sourceChecksum).toMatch(/^sha256:[0-9a-f]{64}$/)
  })
})
