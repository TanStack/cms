import { Buffer } from 'node:buffer'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, normalizeSession } from '../src/index'
import { createMockAuth } from '@tanstack/cms-ui-react'
import {
  deleteMedia,
  hasImageAi,
  hasTextAi,
  listMedia,
  readImage,
  resolveAuthSession,
  saveImage,
} from '@tanstack/cms-api'
import {
  approve,
  closeStore,
  commitDocument,
  dbFile,
  deleteDocument,
  listAudit,
  listDocuments,
  listPending,
  listPublicDocuments,
  listRevisions,
  listTranslations,
  populateRelations,
  queryDocuments,
  readDocument,
  readDocumentBySlug,
  readDocumentWithPending,
  readSingleton,
  reject,
  requireAdmin,
  requireAuthenticated,
  requireEditor,
  resolveSession,
  restoreRevision,
  runOp,
  runScheduledPublishing,
  scheduleDocument,
  stageWrite,
  unpublishDocument,
  verifyMcpAccess,
} from '../src/server'

describe('SQLite store, revisions, scheduling, and i18n', () => {
  const tempDirs: Array<string> = []

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setupTestCms(
    dataDir: string,
    seedDocs?: Record<string, Record<string, any>>,
    extraPostCollectionConfig?: Record<string, any>,
  ) {
    defineCms({
      dataDir,
      collections: {
        post: {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'text' },
            {
              name: 'tags',
              label: 'Tags',
              type: 'multiselect',
              options: ['news', 'release', 'ai'],
            },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
          ...extraPostCollectionConfig,
        } as any,
      },
      blockTypes: [
        {
          type: 'richText',
          label: 'Rich Text',
          fields: [{ name: 'markdown', label: 'Markdown', type: 'textarea' }],
        },
      ],
      seed: seedDocs ? { documents: seedDocs } : undefined,
    })
  }

  it('persists documents to SQLite (.data/cms.db) and tracks revision history', () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        hello: { title: 'Hello v1', tags: ['news'], published: true },
      },
    })

    const initial = readDocument('post', 'hello')
    expect(existsSync(dbFile())).toBe(true)
    expect(initial?.title).toBe('Hello v1')
    expect(initial?._revision).toBe(1)

    // Commit a second revision
    const v2 = commitDocument('post', 'hello', {
      title: 'Hello v2',
      tags: ['news', 'release'],
      published: true,
    })
    expect(v2._revision).toBe(2)

    const revisions = listRevisions('post', 'hello')
    expect(revisions).toHaveLength(2)
    expect(revisions[0]?.revision).toBe(2)
    expect(revisions[0]?.doc.title).toBe('Hello v2')
    expect(revisions[1]?.revision).toBe(1)
    expect(revisions[1]?.doc.title).toBe('Hello v1')

    // Restore revision 1 directly (human)
    const restored = restoreRevision('post', 'hello', 1)
    expect((restored as any).title).toBe('Hello v1')
    expect((restored as any)._revision).toBe(3)
    expect(listRevisions('post', 'hello')).toHaveLength(3)
  })

  it('automatically imports legacy cms.json on first SQLite initialization', () => {
    const dir = makeTempDir()
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'cms.json'),
      JSON.stringify({
        documents: {
          post: {
            'from-json': {
              title: 'Migrated from JSON',
              tags: ['ai'],
              published: true,
            },
          },
        },
        pending: {},
        audit: [],
      }),
    )

    setupTestCms(dir)
    const doc = readDocument('post', 'from-json')
    expect(doc?.title).toBe('Migrated from JSON')
    expect(doc?._revision).toBe(1)
  })

  it('stages agent writes, approves/rejects them, and logs audit & revisions', () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    const staged = stageWrite({
      collection: 'post',
      docId: 'agent-post',
      type: 'create',
      doc: { title: 'Draft by Agent', tags: ['ai'], published: false },
      actor: 'mcp',
      instruction: 'Write an AI announcement',
    })

    expect(listPending()).toHaveLength(1)
    expect(readDocument('post', 'agent-post')).toBeNull()

    approve(staged.id)
    expect(listPending()).toHaveLength(0)
    const committed = readDocument('post', 'agent-post')
    expect(committed?.title).toBe('Draft by Agent')
    expect(committed?._revision).toBe(1)
    expect(listAudit()[0]?.decision).toBe('approved')

    // Stage an update and reject it
    const stagedUpdate = stageWrite({
      collection: 'post',
      docId: 'agent-post',
      type: 'update',
      doc: { title: 'Bad Update', tags: [], published: false },
      actor: 'webmcp',
    })
    reject(stagedUpdate.id)
    expect(readDocument('post', 'agent-post')?.title).toBe('Draft by Agent')
    expect(listAudit()[0]?.decision).toBe('rejected')
  })

  it('supports scheduled publishing and auto-publishes when publishAt is reached', () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        launch: { title: 'Launch Post', tags: ['release'], published: false },
      },
    })

    // Schedule in the future
    scheduleDocument('post', 'launch', '2099-01-01T00:00:00.000Z')
    const summaryBefore = listDocuments('post').find((d) => d.id === 'launch')
    expect(summaryBefore?.published).toBe(false)
    expect(summaryBefore?.scheduled).toBe(true)
    expect(summaryBefore?.publishAt).toBe('2099-01-01T00:00:00.000Z')

    // Simulate clock reaching 2099-01-02
    const autoPublished = runScheduledPublishing('2099-01-02T00:00:00.000Z')
    expect(autoPublished).toHaveLength(1)
    expect(autoPublished[0]?.id).toBe('launch')

    const afterDoc = readDocument('post', 'launch')
    expect(afterDoc?.published).toBe(true)
  })

  it('tracks multi-locale document variants and exposes new ops via runOp', () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        welcome: {
          title: 'Welcome',
          tags: ['news'],
          published: true,
          locale: 'en',
        },
        'welcome-es': {
          title: 'Bienvenidos',
          tags: ['news'],
          published: true,
          locale: 'es',
          translationOf: 'welcome',
        },
      },
    })

    const esDocs = listDocuments('post', { locale: 'es' })
    expect(esDocs).toHaveLength(1)
    expect(esDocs[0]?.id).toBe('welcome-es')

    const translations = listTranslations('post', 'welcome')
    expect(translations).toHaveLength(2)
    expect(translations.map((t) => t.locale).sort()).toEqual(['en', 'es'])

    // Test runOp for new agent/MCP operations
    const revsViaOp = runOp(
      'list_revisions',
      { collection: 'post', id: 'welcome' },
      'mcp',
    ) as Array<any>
    expect(revsViaOp).toHaveLength(1)

    const translationsViaOp = runOp(
      'list_translations',
      { collection: 'post', id: 'welcome-es' },
      'mcp',
    ) as Array<any>
    expect(translationsViaOp).toHaveLength(2)

    const scheduleViaOp = runOp(
      'schedule_document',
      {
        collection: 'post',
        id: 'welcome',
        publishAt: '2099-05-01T12:00:00.000Z',
      },
      'content-agent',
    ) as { staged: boolean }
    expect(scheduleViaOp.staged).toBe(true)

    const restoreViaOp = runOp(
      'restore_revision',
      { collection: 'post', id: 'welcome', revision: '1' },
      'content-agent',
    ) as { staged: boolean }
    expect(restoreViaOp.staged).toBe(true)
  })

  it('coalesces pending writes and supports readDocumentWithPending across agent tool calls', () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    // Agent creates a new document (staged in pending)
    const created = runOp(
      'create_document',
      {
        collection: 'post',
        id: 'staged-draft',
        doc: { title: 'Initial Draft', tags: ['ai'], published: false },
        instruction: 'Create draft',
      },
      'content-agent',
    ) as { staged: boolean; pendingId: string }
    expect(created.staged).toBe(true)
    expect(listPending()).toHaveLength(1)

    // Agent reads the document it just staged
    const withPending = readDocumentWithPending('post', 'staged-draft')
    expect(withPending.isPending).toBe(true)
    expect(withPending.pendingId).toBe(created.pendingId)
    expect(withPending.doc?.title).toBe('Initial Draft')

    const viaReadOp = runOp(
      'read_document',
      { collection: 'post', id: 'staged-draft' },
      'content-agent',
    ) as any
    expect(viaReadOp.title).toBe('Initial Draft')

    // Agent updates the staged document before human approval -> coalesces into single pending row
    const updated = runOp(
      'update_document',
      {
        collection: 'post',
        id: 'staged-draft',
        doc: { title: 'Refined Draft', tags: ['ai', 'news'], published: true },
        instruction: 'Refine draft',
      },
      'content-agent',
    ) as { staged: boolean; pendingId: string; resultingDocument: any }
    expect(updated.staged).toBe(true)
    expect(updated.pendingId).toBe(created.pendingId)
    expect(listPending()).toHaveLength(1)
    expect(listPending()[0]?.after.title).toBe('Refined Draft')
  })

  it('supports deleteDocument (staged & direct) and unpublishDocument', () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        first: {
          title: 'First Post',
          tags: ['news'],
          published: true,
          publishAt: '2026-01-01T00:00:00.000Z',
        },
        second: { title: 'Second Post', tags: ['ai'], published: true },
      },
    })

    // Unpublish directly
    const unpublished = unpublishDocument('post', 'first') as any
    expect(unpublished.published).toBe(false)
    expect(unpublished.publishAt).toBeUndefined()
    expect(readDocument('post', 'first')?.published).toBe(false)

    // Stage unpublish via runOp
    const stagedUnpub = runOp(
      'unpublish_document',
      { collection: 'post', id: 'second', instruction: 'Take offline' },
      'mcp',
    ) as { staged: boolean; pendingId: string }
    expect(stagedUnpub.staged).toBe(true)
    approve(stagedUnpub.pendingId)
    expect(readDocument('post', 'second')?.published).toBe(false)

    // Stage deletion via runOp and approve it
    const stagedDel = runOp(
      'delete_document',
      { collection: 'post', id: 'first', instruction: 'Remove obsolete post' },
      'mcp',
    ) as { staged: boolean; pendingId: string }
    expect(stagedDel.staged).toBe(true)
    expect(readDocument('post', 'first')).not.toBeNull()
    approve(stagedDel.pendingId)
    expect(readDocument('post', 'first')).toBeNull()
    expect(listAudit()[0]?.type).toBe('delete')
    expect(listAudit()[0]?.decision).toBe('approved')

    // Direct deletion by human
    const deletedDirect = deleteDocument('post', 'second')
    expect(deletedDirect).toBe(true)
    expect(readDocument('post', 'second')).toBeNull()
  })

  it('supports queryDocuments, readDocumentBySlug, and listPublicDocuments', () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        alpha: {
          title: 'Alpha Release',
          slug: '/blog/alpha',
          tags: ['release'],
          published: true,
        },
        beta: {
          title: 'Beta Preview',
          slug: 'blog/beta',
          tags: ['ai', 'release'],
          published: false,
        },
        gamma: {
          title: 'Gamma AI Deep Dive',
          slug: 'gamma',
          tags: ['ai'],
          published: true,
        },
      },
    })

    // readDocumentBySlug (with and without leading slash, and publishedOnly filter)
    expect(readDocumentBySlug('post', 'blog/alpha')?.id).toBe('alpha')
    expect(readDocumentBySlug('post', '/blog/alpha')?.id).toBe('alpha')
    expect(readDocumentBySlug('post', 'blog/beta')?.id).toBe('beta')
    expect(
      readDocumentBySlug('post', 'blog/beta', { publishedOnly: true }),
    ).toBeNull()

    // listPublicDocuments excludes unpublished drafts
    const pub = listPublicDocuments('post')
    expect(Object.keys(pub.post ?? {}).sort()).toEqual(['alpha', 'gamma'])

    // queryDocuments with search query, publishedOnly, where, sort, limit/offset
    const searchAi = queryDocuments({
      collection: 'post',
      query: 'deep dive',
    })
    expect(searchAi.total).toBe(1)
    expect(searchAi.items[0]?.id).toBe('gamma')

    const pubOnly = queryDocuments({
      collection: 'post',
      publishedOnly: true,
      sort: { field: 'title', dir: 'desc' },
    })
    expect(pubOnly.total).toBe(2)
    expect(pubOnly.items.map((i) => i.id)).toEqual(['gamma', 'alpha'])

    const byTag = queryDocuments({
      collection: 'post',
      where: { tags: 'release' },
      sort: { field: 'id', dir: 'asc' },
      limit: 1,
      offset: 1,
    })
    expect(byTag.total).toBe(2)
    expect(byTag.items).toHaveLength(1)
    expect(byTag.items[0]?.id).toBe('beta')
  })

  it('invokes collection lifecycle hooks (beforeChange, afterChange, afterRead, beforeDelete)', () => {
    const dir = makeTempDir()
    const events: Array<string> = []
    setupTestCms(
      dir,
      {},
      {
        hooks: {
          beforeChange: ({ doc, operation }: any) => {
            events.push(`beforeChange:${operation}`)
            return { ...doc, slug: `/auto/${String(doc.title).toLowerCase()}` }
          },
          afterChange: ({ id, operation }: any) => {
            events.push(`afterChange:${operation}:${id}`)
          },
          afterRead: ({ doc }: any) => ({
            ...doc,
            readHookTag: 'enriched',
          }),
          beforeDelete: ({ id, actor }: any) => {
            events.push(`beforeDelete:${id}:${actor}`)
          },
        },
      },
    )

    const committed = commitDocument('post', 'hooked', {
      title: 'Hooked',
      tags: ['news'],
      published: true,
    })
    expect(committed.slug).toBe('/auto/hooked')

    const loaded = readDocument('post', 'hooked') as any
    expect(loaded.readHookTag).toBe('enriched')

    deleteDocument('post', 'hooked', { actor: 'editor' })
    expect(events).toEqual([
      'beforeChange:create',
      'afterChange:create:hooked',
      'beforeDelete:hooked:editor',
    ])
  })

  it('lists and deletes uploaded media items and verifies MCP access guards', async () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    // Minimal PNG header bytes
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ])
    const url = saveImage(pngBytes)
    expect(readImage(url)?.mime).toBe('image/png')

    const items = listMedia()
    expect(items).toHaveLength(1)
    expect(items[0]?.url).toBe(url)
    expect(items[0]?.ext).toBe('png')
    expect(items[0]?.sizeBytes).toBe(pngBytes.length)

    // Path traversal attempt is rejected
    expect(deleteMedia('../../etc/passwd')).toBe(false)

    // Valid delete removes the file
    expect(deleteMedia(url)).toBe(true)
    expect(listMedia()).toHaveLength(0)

    // SVG and AVIF media sniffing
    const svgBytes = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    )
    const svgUrl = saveImage(svgBytes, 'image/svg+xml')
    expect(readImage(svgUrl)?.mime).toBe('image/svg+xml')

    const avifBytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
    ])
    const avifUrl = saveImage(avifBytes)
    expect(readImage(avifUrl)?.mime).toBe('image/avif')

    // Default unconfigured MCP access is allowed
    const openReq = new Request('http://localhost/api/mcp')
    expect((await verifyMcpAccess(openReq)).allowed).toBe(true)
  })

  it('supports singleton collections, relation population, custom slugField, and approve({ publish: true })', () => {
    const dir = makeTempDir()
    defineCms({
      dataDir: dir,
      collections: {
        settings: {
          name: 'settings',
          label: 'Site Settings',
          titleField: 'siteTitle',
          isSingleton: true,
          fields: [
            { name: 'siteTitle', label: 'Site Title', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        },
        author: {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [
            { name: 'name', label: 'Name', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        },
        post: {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          slugField: 'customPath',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'customPath', label: 'Custom Path', type: 'text' },
            {
              name: 'author',
              label: 'Author',
              type: 'relation',
              collection: 'author',
            },
            {
              name: 'relatedPosts',
              label: 'Related Posts',
              type: 'relation',
              collection: 'post',
              many: true,
            },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        },
      },
      blockTypes: [],
      seed: {
        documents: {
          settings: {
            settings: { siteTitle: 'Acme Blog', published: true },
          },
          author: {
            jane: { name: 'Jane Doe', published: true },
            ghost: { name: 'Unpublished Author', published: false },
          },
          post: {
            intro: {
              title: 'Intro Post',
              customPath: '/articles/intro',
              author: 'jane',
              relatedPosts: ['deep-dive', 'draft-post'],
              published: true,
            },
            'deep-dive': {
              title: 'Deep Dive',
              customPath: '/articles/deep-dive',
              author: 'jane',
              relatedPosts: [],
              published: true,
            },
            'draft-post': {
              title: 'Draft Post',
              customPath: '/articles/draft',
              author: 'ghost',
              relatedPosts: [],
              published: false,
            },
          },
        },
      },
    })

    // Singleton reading and single-document constraint
    const singleton = readSingleton('settings')
    expect(singleton?.id).toBe('settings')
    expect(singleton?.doc.siteTitle).toBe('Acme Blog')

    // Updating the existing singleton ID succeeds
    const updatedSingleton = commitDocument('settings', 'settings', {
      siteTitle: 'Acme Blog v2',
      published: true,
    })
    expect(updatedSingleton.siteTitle).toBe('Acme Blog v2')

    // Creating a second document with a different ID in a singleton collection throws
    expect(() =>
      commitDocument('settings', 'second-settings', {
        siteTitle: 'Duplicate',
        published: true,
      }),
    ).toThrow(/Singleton collection "settings" only allows a single document/)

    expect(() =>
      stageWrite({
        collection: 'settings',
        docId: 'second-settings',
        type: 'create',
        doc: { siteTitle: 'Duplicate' },
        actor: 'mcp',
      }),
    ).toThrow(/Singleton collection "settings" only allows a single document/)

    // Custom slugField resolution + relation population
    const foundByCustomSlug = readDocumentBySlug('post', 'articles/intro', {
      publishedOnly: true,
      populate: true,
    })
    expect(foundByCustomSlug?.id).toBe('intro')
    expect((foundByCustomSlug?.relations?.author as any)?.name).toBe('Jane Doe')
    // publishedOnly filters out 'draft-post' from relatedPosts!
    expect(
      (foundByCustomSlug?.relations?.relatedPosts as Array<any>).map(
        (d) => d.title,
      ),
    ).toEqual(['Deep Dive'])

    // Direct populateRelations without publishedOnly includes draft relations
    const allRels = populateRelations('post', foundByCustomSlug!.doc)
    expect((allRels.relatedPosts as Array<any>).map((d) => d.title)).toEqual([
      'Deep Dive',
      'Draft Post',
    ])

    // queryDocuments with populate: true
    const queried = queryDocuments({
      collection: 'post',
      publishedOnly: true,
      populate: true,
    })
    expect(queried.items).toHaveLength(2)
    expect((queried.items[0]?.relations?.author as any)?.name).toBe('Jane Doe')

    // approve(pendingId, { publish: true }) sets published: true on draft proposals
    const stagedDraft = stageWrite({
      collection: 'post',
      docId: 'agent-created',
      type: 'create',
      doc: {
        title: 'Agent Created',
        customPath: '/articles/agent-created',
        author: 'jane',
        relatedPosts: [],
        published: false,
      },
      actor: 'content-agent',
    })
    const approvedPublished = approve(stagedDraft.id, { publish: true })
    expect(approvedPublished.after.published).toBe(true)
    expect(readDocument('post', 'agent-created')?.published).toBe(true)
  })

  it('enforces authentication, role guards, and MCP API keys when configured', async () => {
    const dir = makeTempDir()
    const mockAuth = createMockAuth({ defaultRole: 'unauthenticated' })
    defineCms({
      dataDir: dir,
      collections: {},
      blockTypes: [],
      auth: mockAuth,
      mcp: {
        apiKey: 'secret-mcp-token',
        requireAuth: true,
      },
    })

    // Unauthenticated request
    const anonReq = new Request('http://localhost/admin')
    const anonSession = await resolveSession(anonReq)
    expect(anonSession.isAuthenticated).toBe(false)
    expect(anonSession.isAdmin).toBe(false)
    await expect(requireAuthenticated(anonReq)).rejects.toThrow(/Unauthorized/)
    await expect(requireAdmin(anonReq)).rejects.toThrow(/Forbidden/)
    await expect(requireEditor(anonReq)).rejects.toThrow(/Forbidden/)

    // Customer request (authenticated, non-admin, non-editor)
    const customerReq = new Request('http://localhost/admin', {
      headers: { cookie: 'cms_mock_role=customer' },
    })
    const customerSession = await requireAuthenticated(customerReq)
    expect(customerSession.isAuthenticated).toBe(true)
    expect(customerSession.isAdmin).toBe(false)
    await expect(requireAdmin(customerReq)).rejects.toThrow(/Forbidden/)
    await expect(requireEditor(customerReq)).rejects.toThrow(/Forbidden/)

    // Admin request
    const adminReq = new Request('http://localhost/admin', {
      headers: { cookie: 'cms_mock_role=admin' },
    })
    const adminSession = await requireAdmin(adminReq)
    expect(adminSession.isAdmin).toBe(true)
    expect((await requireEditor(adminReq)).isAdmin).toBe(true)

    // normalizeSession handles CmsUser and CmsSession shapes
    expect(
      normalizeSession({ id: 'u1', name: 'Editor', role: 'admin' }).isAdmin,
    ).toBe(true)
    expect(
      normalizeSession({ id: 'u2', name: 'Viewer', role: 'viewer' }).isAdmin,
    ).toBe(false)

    // MCP access guards with apiKey + requireAuth
    expect((await verifyMcpAccess(anonReq)).allowed).toBe(false)
    const bearerReq = new Request('http://localhost/api/mcp', {
      headers: { authorization: 'Bearer secret-mcp-token' },
    })
    expect((await verifyMcpAccess(bearerReq)).allowed).toBe(true)
    const headerKeyReq = new Request('http://localhost/api/mcp', {
      headers: { 'x-cms-api-key': 'secret-mcp-token' },
    })
    expect((await verifyMcpAccess(headerKeyReq)).allowed).toBe(true)
    // Admin session fallback when requireAuth is true
    expect((await verifyMcpAccess(adminReq)).allowed).toBe(true)
  })

  it('detects AI capabilities and reflects them in session resolution', async () => {
    // With environment variables unset and no custom adapter:
    const origAnthropic = process.env.ANTHROPIC_API_KEY
    const origGemini = process.env.GEMINI_API_KEY
    const origGoogle = process.env.GOOGLE_API_KEY

    try {
      delete process.env.ANTHROPIC_API_KEY
      delete process.env.GEMINI_API_KEY
      delete process.env.GOOGLE_API_KEY

      defineCms({
        collections: {},
        blockTypes: [],
      })

      expect(hasTextAi()).toBe(false)
      expect(hasImageAi()).toBe(false)

      const session = await resolveAuthSession()
      expect(session.ai).toEqual({
        text: false,
        image: false,
      })

      // When Anthropic and Gemini keys are provided:
      process.env.ANTHROPIC_API_KEY = 'test-anthropic-key'
      process.env.GEMINI_API_KEY = 'test-gemini-key'

      expect(hasTextAi()).toBe(true)
      expect(hasImageAi()).toBe(true)

      const activeSession = await resolveAuthSession()
      expect(activeSession.ai).toEqual({
        text: true,
        image: true,
      })

      // When custom adapters are configured in defineCms:
      delete process.env.ANTHROPIC_API_KEY
      delete process.env.GEMINI_API_KEY

      defineCms({
        collections: {},
        blockTypes: [],
        ai: {
          textAdapter: () => ({ custom: true }),
          imageAdapter: () => ({ custom: true }),
        },
      })

      expect(hasTextAi()).toBe(true)
      expect(hasImageAi()).toBe(true)

      const customSession = await resolveAuthSession()
      expect(customSession.ai).toEqual({
        text: true,
        image: true,
      })
    } finally {
      if (origAnthropic) process.env.ANTHROPIC_API_KEY = origAnthropic
      else delete process.env.ANTHROPIC_API_KEY
      if (origGemini) process.env.GEMINI_API_KEY = origGemini
      else delete process.env.GEMINI_API_KEY
      if (origGoogle) process.env.GOOGLE_API_KEY = origGoogle
      else delete process.env.GOOGLE_API_KEY
    }
  })
})
