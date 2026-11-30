import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  atprotoCommand,
  init,
  main,
  patchRouter,
  patchViteConfig,
} from '../src/index'
import { CONFIG_TEMPLATE, DEFINITION_TEMPLATE } from '../src/commands/init'
import type { Io } from '../src/index'

const APP = fileURLToPath(new URL('./fixtures/app', import.meta.url))
const dirs: Array<string> = []

function tmp() {
  const d = mkdtempSync(path.join(tmpdir(), 'tanstack-cms-cli-'))
  dirs.push(d)
  return d
}

function capture(): Io & { out: Array<string>; err: Array<string> } {
  const out: Array<string> = []
  const err: Array<string> = []
  return {
    out,
    err,
    log: (m) => out.push(m),
    error: (m) => err.push(m),
  }
}

async function run(args: Array<string>) {
  const io = capture()
  const code = await main(
    [...args, '--cwd', path.relative(process.cwd(), APP)],
    io,
  )
  return { code, out: io.out.join('\n'), err: io.err.join('\n') }
}

beforeEach(() => {
  process.env.CMS_FIXTURE_DATA_DIR = tmp()
})

afterEach(() => {
  delete process.env.CMS_FIXTURE_DATA_DIR
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('tanstack-cms data commands', () => {
  it('migrates, then reports the schema as up to date', async () => {
    const before = await run(['migrate', '--status'])
    expect(before.out).toMatch(/postgres: schema v0 of v\d+ \(\d+ pending\)/)
    const migrated = await run(['migrate'])
    expect(migrated.code).toBe(0)
    expect(migrated.out).toMatch(/applied migration\(s\) 1, 2/)
    expect((await run(['migrate', '--status'])).out).toMatch(/up to date/)
  })

  it('exports, imports with replace, and backs up', async () => {
    const outDir = tmp()
    const file = path.join(outDir, 'content.json')
    const exported = await run(['export', '--out', file, '--revisions'])
    expect(exported.code).toBe(0)
    expect(exported.out).toMatch(/Exported 2 document\(s\), 2 revision\(s\)/)
    const data = JSON.parse(readFileSync(file, 'utf8')) as {
      documents: Array<{ id: string; doc: { title: string } }>
    }
    expect(data.documents.map((d) => d.id).sort()).toEqual(['draft', 'hello'])

    const edited = {
      ...data,
      revisions: undefined,
      documents: data.documents
        .filter((d) => d.id === 'hello')
        .map((d) => ({ ...d, doc: { ...d.doc, title: 'Hello again' } })),
    }
    writeFileSync(file, JSON.stringify(edited))

    const refused = await run(['import', file, '--mode', 'replace'])
    expect(refused.code).toBe(1)
    expect(refused.err).toMatch(/--yes/)

    const imported = await run(['import', file, '--mode', 'replace', '--yes'])
    expect(imported.code).toBe(0)
    expect(imported.out).toMatch(/0 created, 1 updated, 0 skipped, 1 deleted/)

    const after = await run(['export', '--out', file])
    expect(after.out).toMatch(/Exported 1 document/)
    const titles = (
      JSON.parse(readFileSync(file, 'utf8')) as typeof data
    ).documents.map((d) => d.doc.title)
    expect(titles).toEqual(['Hello again'])

    const backupDir = path.join(outDir, 'backup')
    const backedUp = await run(['backup', '--out', backupDir])
    expect(backedUp.code).toBe(0)
    expect(existsSync(path.join(backupDir, 'content.json'))).toBe(true)
    expect(existsSync(path.join(backupDir, 'manifest.json'))).toBe(true)
  })

  it('seed is a no-op on a seeded store unless forced', async () => {
    expect((await run(['seed'])).out).toMatch(/nothing seeded/)
    expect((await run(['seed', '--force'])).out).toMatch(/Seeded 2 document/)
  })

  it('reports usage errors', async () => {
    expect((await run(['bogus'])).code).toBe(2)
    expect((await run(['import'])).code).toBe(2)
    expect((await run(['import', 'x.json', '--mode', 'nope'])).code).toBe(2)
    const io = capture()
    expect(await main(['migrate', '--cwd', tmp()], io)).toBe(1)
    expect(io.err.join('')).toMatch(/No CMS config found/)
  })

  it('prints the version and help, and rejects unknown flags', async () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string }
    const version = await run(['--version'])
    expect(version.code).toBe(0)
    expect(version.out).toBe(pkg.version)
    const help = await run(['--help'])
    expect(help.code).toBe(0)
    expect(help.out).toMatch(/tanstack-cms <command>/)
    const none = capture()
    expect(await main([], none)).toBe(2)
    expect(none.out.join('')).toMatch(/tanstack-cms <command>/)
    const bad = await run(['migrate', '--nope'])
    expect(bad.code).toBe(2)
    expect(bad.err).toMatch(/--nope/)
  })

  it('trims --collections lists for export and migrate-content', async () => {
    const file = path.join(tmp(), 'only-posts.json')
    const exported = await run([
      'export',
      '--out',
      file,
      '--collections',
      'post, ,',
    ])
    expect(exported.code).toBe(0)
    const data = JSON.parse(readFileSync(file, 'utf8')) as {
      documents: Array<{ collection: string }>
    }
    expect(new Set(data.documents.map((d) => d.collection))).toEqual(
      new Set(['post']),
    )
    const dry = await run([
      'migrate-content',
      '--dry-run',
      '--collections',
      ' post ',
    ])
    expect(dry.code).toBe(0)
  })

  it('writes to the console by default', async () => {
    const { consoleIo } = await import('../src/io')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    consoleIo.log('out')
    consoleIo.error('err')
    expect(log).toHaveBeenCalledWith('out')
    expect(error).toHaveBeenCalledWith('err')
    log.mockRestore()
    error.mockRestore()
  })
})

describe('tanstack-cms init', () => {
  it('scaffolds the config and patches vite, router, and .gitignore', async () => {
    const dir = tmp()
    mkdirSync(path.join(dir, 'src'))
    writeFileSync(
      path.join(dir, 'vite.config.ts'),
      "import { defineConfig } from 'vite'\nimport { tanstackStart } from '@tanstack/react-start/plugin/vite'\n\nexport default defineConfig({ plugins: [tanstackStart()] })\n",
    )
    writeFileSync(
      path.join(dir, 'src/router.tsx'),
      "import { createRouter } from '@tanstack/react-router'\nexport const getRouter = () => createRouter({})\n",
    )
    const io = capture()
    expect(await main(['init', '--cwd', dir], io)).toBe(0)
    expect(readFileSync(path.join(dir, 'src/cms.config.ts'), 'utf8')).toMatch(
      /defineCms\(definition, \{/,
    )
    expect(
      readFileSync(path.join(dir, 'src/cms.definition.ts'), 'utf8'),
    ).toMatch(/from '@tanstack\/cms-core\/definition'/)
    const vite = readFileSync(path.join(dir, 'vite.config.ts'), 'utf8')
    expect(vite).toMatch(/tanstackCms\(\),/)
    expect(vite).toMatch(/virtualRouteConfig: createRoutes\(definition\)/)
    expect(vite).toMatch(
      /import \{ definition \} from '\.\/src\/cms\.definition'/,
    )
    expect(vite).toMatch(/from '@tanstack\/cms-ui-react\/vite'/)
    expect(readFileSync(path.join(dir, 'src/router.tsx'), 'utf8')).toMatch(
      /import '\.\/cms\.config'/,
    )
    expect(readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe('.data/\n')

    const again = capture()
    await main(['init', '--cwd', dir], again)
    expect(again.out.join('\n')).toMatch(/already exists/)

    rmSync(path.join(dir, 'src/cms.config.ts'))
    const partial = capture()
    await main(['init', '--cwd', dir], partial)
    expect(partial.out.join('\n')).toMatch(
      /src\/cms\.definition\.ts already exists/,
    )
    expect(existsSync(path.join(dir, 'src/cms.config.ts'))).toBe(false)

    const forced = capture()
    await main(['init', '--cwd', dir, '--force'], forced)
    expect(forced.out.join('\n')).toMatch(/created src\/cms\.config\.ts/)
  })

  it('leaves vite configs it cannot patch for manual edits', () => {
    expect(patchViteConfig('tanstackStart({ srcDirectory: "app" })')).toBeNull()
    expect(patchRouter("import './cms.config'\n", './cms.config')).toBe(
      "import './cms.config'\n",
    )
  })

  it('rejects malformed export bundles on import', async () => {
    const outDir = tmp()
    const badFile = path.join(outDir, 'bad.json')
    writeFileSync(badFile, JSON.stringify({ version: 1, collections: null }))
    const bad = await run(['import', badFile])
    expect(bad.code).toBe(1)
    expect(bad.err).toContain('Not a TanStack CMS export')
  })

  it('includes -w in pnpm install instructions when in a workspace root', () => {
    const dir = tmp()
    writeFileSync(
      path.join(dir, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n',
    )
    const io = capture()
    init({ dir }, io)
    expect(io.out.join('\n')).toContain('pnpm add -w @tanstack/cms-core')
  })

  it('prints npm install when the project has a package-lock.json', () => {
    const dir = tmp()
    writeFileSync(path.join(dir, 'package-lock.json'), '{}')
    const io = capture()
    init({ dir }, io)
    expect(io.out.join('\n')).toContain('npm install @tanstack/cms-core')
  })

  it('fails loudly when the vite config cannot be patched (D13)', async () => {
    const dir = tmp()
    writeFileSync(
      path.join(dir, 'vite.config.ts'),
      "import { tanstackStart } from '@tanstack/react-start/plugin/vite'\n" +
        "export default { plugins: [tanstackStart({ srcDirectory: 'app' })] }\n",
    )
    const io = capture()
    const result = init({ dir }, io)
    expect(result.blocked).toHaveLength(1)
    expect(io.err.join('\n')).toMatch(/✗ Could not patch .*vite\.config\.ts/)
    // The CLI surfaces it as a non-zero exit, not a silent note.
    expect(await main(['init', '--dir', dir], capture())).toBe(1)
  })

  it('scaffold templates stay in sync with the current API (string-drift guard, D13)', async () => {
    const def = await import('@tanstack/cms-core/definition')
    const core = await import('@tanstack/cms-core')
    // Every symbol the templates import must still be a real export.
    expect(typeof def.defineCmsDefinition).toBe('function')
    expect(typeof def.defineCollection).toBe('function')
    expect(typeof core.defineCms).toBe('function')
    // Locator era: publicPrefix, no hand-written `path:` arrow (D13).
    expect(DEFINITION_TEMPLATE).toContain('publicPrefix')
    expect(DEFINITION_TEMPLATE).not.toMatch(/\bpath:\s*\(/)
    expect(DEFINITION_TEMPLATE).toContain(
      "from '@tanstack/cms-core/definition'",
    )
    // No retired dialect markers leak back into the scaffold.
    for (const retired of ['cmsVirtualRoutes', 'createRoutes(', 'publicRead'])
      expect(`${DEFINITION_TEMPLATE}${CONFIG_TEMPLATE}`).not.toContain(retired)
    // The config template wires the two-file split and the PGlite dev default.
    expect(CONFIG_TEMPLATE).toContain("from './cms.definition'")
    expect(CONFIG_TEMPLATE).toContain('defineCms(definition')
    expect(CONFIG_TEMPLATE).toContain(
      "createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'",
    )
    expect(CONFIG_TEMPLATE).toContain('createPgliteStorage({')
  })
})

describe('tanstack-cms migrate-wp and skill commands', () => {
  it('lists and installs Integration Skills in code and base modes', async () => {
    const dir = tmp()
    const listIo = capture()
    expect(await main(['skill', 'list', '--cwd', dir], listIo)).toBe(0)
    expect(listIo.out.join('\n')).toContain(
      '@tanstack/skill-forms-lead-capture',
    )

    const addCodeIo = capture()
    expect(
      await main(
        [
          'skill',
          'add',
          'forms-lead-capture',
          '--target',
          'code',
          '--out',
          dir,
          '--cwd',
          dir,
        ],
        addCodeIo,
      ),
    ).toBe(0)
    expect(addCodeIo.out.join('\n')).toContain(
      'Installed @tanstack/skill-forms-lead-capture',
    )

    const addBaseIo = capture()
    expect(
      await main(
        ['skill', 'add', 'seo-autonomous', '--target', 'base', '--cwd', dir],
        addBaseIo,
      ),
    ).toBe(0)
    expect(addBaseIo.out.join('\n')).toContain(
      'Staged @tanstack/skill-seo-autonomous',
    )
  })

  it('evacuates a WordPress WXR file via migrate-wp', async () => {
    const dir = tmp()
    const wxrPath = path.join(dir, 'export.xml')
    writeFileSync(
      wxrPath,
      `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/">
<channel>
  <item>
    <title>Welcome Agency</title>
    <link>https://agency.example.com/2024/05/welcome-agency/</link>
    <wp:post_id>10</wp:post_id>
    <wp:post_date_gmt>2024-05-01 12:00:00</wp:post_date_gmt>
    <wp:post_name>welcome-agency</wp:post_name>
    <wp:status>publish</wp:status>
    <wp:post_type>post</wp:post_type>
    <content:encoded><![CDATA[<p>Hello [contact-form-7 id="1" title="Contact"]</p>]]></content:encoded>
    <excerpt:encoded><![CDATA[Welcome excerpt]]></excerpt:encoded>
  </item>
</channel>
</rss>`,
    )
    const io = capture()
    const outDir = path.join(dir, 'evacuated')
    const code = await main(
      [
        'migrate-wp',
        '--wxr',
        wxrPath,
        '--out',
        outDir,
        '--target',
        'code',
        '--install-skills',
        '--cwd',
        dir,
      ],
      io,
    )
    expect(code).toBe(0)
    expect(io.out.join('\n')).toContain('WordPress evacuation complete')
    expect(existsSync(path.join(outDir, 'cms.config.ts'))).toBe(true)
    expect(existsSync(path.join(outDir, 'redirects.json'))).toBe(true)
  })
})

describe('tanstack-cms atproto command', () => {
  function fakeClient(feed: Array<Record<string, unknown>> = []) {
    return {
      did: 'did:plc:fake',
      handle: 'me.bsky.social',
      async createRecord({ collection }: { collection: string }) {
        return { uri: `at://did:plc:fake/${collection}/rk1`, cid: 'cid1' }
      },
      async putRecord() {
        return { uri: 'at://x', cid: 'c' }
      },
      async deleteRecord() {},
      async listRecords() {
        return {
          records: feed.map((value, i) => ({
            uri: `at://did:plc:fake/app.bsky.feed.post/rk${i}`,
            cid: `cid${i}`,
            value: value as never,
          })),
        }
      },
      async getAuthorFeed() {
        return {
          feed: feed.map((record, i) => ({
            uri: `at://did:plc:fake/app.bsky.feed.post/rk${i}`,
            cid: `cid${i}`,
            authorDid: 'did:plc:fake',
            record: record as never,
          })),
        }
      },
      async uploadBlob() {
        return {
          $type: 'blob' as const,
          ref: { $link: 'b' },
          mimeType: 'image/png',
          size: 1,
        }
      },
      async downloadBlob() {
        return new Uint8Array()
      },
      async resolveHandle() {
        return 'did:plc:fake'
      },
    }
  }

  it('connect prints the authenticated identity', async () => {
    const io = capture()
    const code = await atprotoCommand(
      {
        subcommand: 'connect',
        cwd: tmp(),
        createClient: async () => fakeClient(),
      },
      io,
    )
    expect(code).toBe(0)
    expect(io.out.join('\n')).toContain('did:plc:fake')
  })

  it('pull writes IR + document artifacts', async () => {
    const dir = tmp()
    const io = capture()
    const code = await atprotoCommand(
      {
        subcommand: 'pull',
        handle: 'me.bsky.social',
        out: dir,
        cwd: dir,
        createClient: async () =>
          fakeClient([
            { text: 'first post', createdAt: '2026-01-01T00:00:00Z' },
            { text: 'second post', createdAt: '2026-01-02T00:00:00Z' },
          ]),
      },
      io,
    )
    expect(code).toBe(0)
    expect(existsSync(path.join(dir, 'atp-ir.jsonl'))).toBe(true)
    const docs = JSON.parse(
      readFileSync(path.join(dir, 'atp-documents.json'), 'utf8'),
    ) as { collection: string; documents: Array<{ doc: { source: string } }> }
    expect(docs.collection).toBe('atproto_posts')
    expect(docs.documents).toHaveLength(2)
    expect(docs.documents[0]?.doc.source).toBe('inbound')
  })

  it('connect reports anonymous sessions and connection failures', async () => {
    const anon = capture()
    expect(
      await atprotoCommand(
        {
          subcommand: 'connect',
          cwd: tmp(),
          createClient: async () => ({ ...fakeClient(), did: '' }),
        },
        anon,
      ),
    ).toBe(0)
    expect(anon.out.join('\n')).toContain('Connected anonymously')

    const failed = capture()
    expect(
      await atprotoCommand(
        {
          cwd: tmp(),
          createClient: async () => {
            throw new Error('bad app password')
          },
        },
        failed,
      ),
    ).toBe(1)
    expect(failed.err).toEqual(['bad app password'])
  })

  it('sync writes artifacts for the requested collection', async () => {
    const dir = tmp()
    const io = capture()
    const code = await atprotoCommand(
      {
        subcommand: 'sync',
        did: 'did:plc:fake',
        since: '2026-01-01T12:00:00Z',
        max: 5,
        collection: 'bsky',
        out: 'out',
        cwd: dir,
        createClient: async () =>
          fakeClient([
            { text: 'old post', createdAt: '2026-01-01T00:00:00Z' },
            { text: 'new post', createdAt: '2026-01-02T00:00:00Z' },
          ]),
      },
      io,
    )
    expect(code).toBe(0)
    const docs = JSON.parse(
      readFileSync(path.join(dir, 'out', 'atp-documents.json'), 'utf8'),
    ) as { collection: string; documents: Array<unknown> }
    expect(docs.collection).toBe('bsky')
    expect(io.out.join('\n')).toContain(
      'tanstack-cms import out/atp-documents.json',
    )
  })

  it('pull surfaces client errors', async () => {
    const io = capture()
    const code = await atprotoCommand(
      {
        subcommand: 'pull',
        handle: 'me.bsky.social',
        mode: 'feed',
        max: 1,
        cwd: tmp(),
        createClient: async () => ({
          ...fakeClient(),
          async getAuthorFeed() {
            throw new Error('rate limited')
          },
          async listRecords() {
            throw new Error('rate limited')
          },
        }),
      },
      io,
    )
    expect(code).toBe(1)
    expect(io.err).toEqual(['rate limited'])
  })

  it('publish posts a stored document', async () => {
    expect((await run(['seed'])).code).toBe(0)
    const io = capture()
    const code = await atprotoCommand(
      {
        subcommand: 'publish',
        args: ['post', 'hello'],
        cwd: APP,
        createClient: async () => fakeClient(),
      },
      io,
    )
    expect(code).toBe(0)
    expect(io.out.join('\n')).toContain(
      'Published post/hello → at://did:plc:fake/app.bsky.feed.post/rk1',
    )
  })

  it('publish reports missing documents, bad configs, and bad usage', async () => {
    const missing = capture()
    expect(
      await atprotoCommand(
        {
          subcommand: 'publish',
          args: ['post', 'nope'],
          cwd: APP,
          createClient: async () => fakeClient(),
        },
        missing,
      ),
    ).toBe(1)
    expect(missing.err).toEqual(['No published document: post/nope'])

    const badConfig = capture()
    expect(
      await atprotoCommand(
        {
          subcommand: 'publish',
          args: ['post', 'hello'],
          config: 'missing.config.ts',
          cwd: APP,
        },
        badConfig,
      ),
    ).toBe(1)
    expect(badConfig.err).toHaveLength(1)

    const usage = capture()
    expect(
      await atprotoCommand(
        { subcommand: 'publish', args: ['post'], cwd: APP },
        usage,
      ),
    ).toBe(2)
  })

  it('rejects a non-numeric --max', async () => {
    const io = capture()
    expect(
      await main(['atproto', 'pull', '--handle', 'x', '--max', 'lots'], io),
    ).toBe(2)
    expect(io.err).toEqual(['--max must be a number'])
  })

  it('pull requires an actor', async () => {
    const io = capture()
    expect(
      await atprotoCommand(
        {
          subcommand: 'pull',
          cwd: tmp(),
          createClient: async () => fakeClient(),
        },
        io,
      ),
    ).toBe(2)
  })

  it('rejects an unknown subcommand', async () => {
    const io = capture()
    expect(
      await atprotoCommand(
        {
          subcommand: 'frobnicate',
          cwd: tmp(),
          createClient: async () => fakeClient(),
        },
        io,
      ),
    ).toBe(2)
  })

  it('is reachable through the main router', async () => {
    const io = capture()
    // Unknown subcommand path still proves routing (no network/SDK needed).
    const code = await main(['atproto', 'frobnicate', '--cwd', tmp()], io)
    expect(code).toBe(2)
    expect(io.err.join('\n')).toContain('Unknown atproto subcommand')
  })
})
