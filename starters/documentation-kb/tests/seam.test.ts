import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collections } from '@tanstack/cms-core'
import { closeStore, commitDocument } from '@tanstack/cms-core/server'
import { invokeAnyOp } from '@tanstack/cms-api'
import { DocsLayout } from '@tanstack/cms-ui-react/site'
import { columnFields } from '@tanstack/cms-ui-react/tools'
import { registerDocumentationKbCms } from '../src/cms.config'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('starter-documentation-kb — Class #7 (Seam S2 & S6) acceptance suite', () => {
  it('serves two product versions (v1 and v2) with hierarchical nav, cross-version search, and S2 schema propagation', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'starter-docs-kb-'))
    dirs.push(dataDir)
    registerDocumentationKbCms({ dataDir })

    // Seed v1 and v2 docs
    await commitDocument('docPage', 'v1-install', {
      title: 'Installing Acme v1',
      slug: 'install',
      version: 'v1',
      section: 'getting-started',
      order: 1,
      deprecatedInV2: true,
      body: 'Use legacySyncClient() in v1.',
      published: true,
    })
    await commitDocument('docPage', 'v2-install', {
      title: 'Installing Acme v2',
      slug: 'install',
      version: 'v2',
      section: 'getting-started',
      order: 1,
      deprecatedInV2: false,
      body: 'Use createAsyncStreamClient() in v2.',
      published: true,
    })
    await commitDocument('docPage', 'v2-auth', {
      title: 'Token Authentication in v2',
      slug: 'auth',
      version: 'v2',
      section: 'guides',
      order: 2,
      deprecatedInV2: false,
      body: 'Configure bearer tokens with createAsyncStreamClient().',
      published: true,
    })

    // Hierarchical nav tree for v2 has 2 sections; v1 has 1 section
    const navV2 = (await invokeAnyOp(
      'getDocsNavTree',
      { version: 'v2' },
      { request: new Request('http://localhost') },
    )) as Array<{ section: string; items: Array<{ id: string }> }>
    expect(navV2).toHaveLength(2)

    const navV1 = (await invokeAnyOp(
      'getDocsNavTree',
      { version: 'v1' },
      { request: new Request('http://localhost') },
    )) as Array<{ section: string; items: Array<{ id: string }> }>
    expect(navV1).toHaveLength(1)
    expect(navV1[0]?.items[0]?.id).toBe('v1-install')

    // Search across all versions vs scoped to v2
    const allInstall = (await invokeAnyOp(
      'searchVersionedDocs',
      { query: 'Installing' },
      { request: new Request('http://localhost') },
    )) as { total: number }
    expect(allInstall.total).toBe(2)

    const v2Only = (await invokeAnyOp(
      'searchVersionedDocs',
      { query: 'Installing', version: 'v2' },
      { request: new Request('http://localhost') },
    )) as { total: number; items: Array<{ id: string }> }
    expect(v2Only.total).toBe(1)
    expect(v2Only.items[0]?.id).toBe('v2-install')

    // S2 + S6: `deprecatedInV2` field propagates to admin `columnFields` and `DocsLayout` is available
    expect(
      columnFields(collections().docPage!).map((f) => f.name),
    ).toContain('deprecatedInV2')
    expect(DocsLayout).toBeTypeOf('function')
  })
})
