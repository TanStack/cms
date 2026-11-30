/**
 * Read the ingest artifacts (server-only). The walker writes nav.json and
 * ingest-report.json to the ingest dir; the preview reads them here to render
 * the sidebar and the /report page. Resolution:
 * DOCS_PREVIEW_INGEST_DIR → <cwd>/.ingest.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export interface IngestIssue {
  file: string
  location: string
  kind: string
  severity: 'error' | 'warning' | 'info'
  reason: string
  message: string
}

export interface IngestReport {
  generatedAt: string
  docsDir: string
  sourceChecksum: string
  summary: {
    pages: number
    sections: number
    assetsReferenced: number
    linksChecked: number
    filesScanned: number
    configJson: boolean
    navSource: Record<string, number>
    issues: number
    issuesBySeverity: Record<'error' | 'warning' | 'info', number>
    issuesByKind: Record<string, number>
  }
  issues: Array<IngestIssue>
}

export interface NavPage {
  slug: string
  title: string
  label?: string
  framework: Array<string>
}
export interface NavData {
  generatedAt: string
  docsDir: string
  sections: Array<{ label: string; pages: Array<NavPage> }>
}

export function ingestDir(): string {
  return (
    process.env.DOCS_PREVIEW_INGEST_DIR || path.join(process.cwd(), '.ingest')
  )
}

function readJson<T>(name: string): T | null {
  const file = path.join(ingestDir(), name)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

export function readReport(): IngestReport | null {
  return readJson<IngestReport>('ingest-report.json')
}

export function readNav(): NavData | null {
  return readJson<NavData>('nav.json')
}
