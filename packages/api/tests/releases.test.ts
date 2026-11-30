import { afterEach, describe, expect, it } from 'vitest'
import {
  defineEventHandler,
  livePublishing,
  releasedPublishing,
} from '@tanstack/cms-core'
import {
  commitDocument,
  getStorage,
  runEventDispatch,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'
import type { CmsConfig } from '@tanstack/cms-core'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(
  name: string,
  input: unknown,
  init: { role?: string } = {},
) {
  const res = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role: init.role,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  const body = (await res.json()) as {
    result?: any
    error?: { code: string; message: string; details?: unknown }
  }
  return {
    status: res.status,
    result: body.result,
    code: body.error?.code,
    details: body.error?.details,
  }
}

/** The stored (served) state of a document — the reader path is unchanged. */
async function live(collection: string, id: string) {
  const row = await (await getStorage()).getDocument(collection, id)
  return row ? { published: row.published, title: row.doc.title } : null
}

/** Outbox delivery is off the write path and may auto-dispatch; wait for it. */
async function waitEvents(sink: Array<unknown>, n: number): Promise<void> {
  for (let i = 0; i < 20 && sink.length < n; i++) {
    await runEventDispatch()
    await new Promise((r) => setTimeout(r, 15))
  }
}

async function pendingFlags(collection: string, id: string) {
  const row = await (await getStorage()).getDocument(collection, id)
  return {
    revision: row?.pendingReleaseRevision ?? null,
    unpublish: row?.pendingReleaseUnpublish ?? false,
  }
}

const released: Array<Record<string, unknown>> = []
const rolledBack: Array<Record<string, unknown>> = []

function base(extra: Partial<CmsConfig> = {}): Partial<CmsConfig> {
  released.length = 0
  rolledBack.length = 0
  return {
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'slug', label: 'Slug', type: 'text' },
          {
            name: 'author',
            label: 'Author',
            type: 'relation',
            collection: 'author',
          },
        ],
      },
      {
        name: 'author',
        label: 'Authors',
        titleField: 'name',
        fields: [{ name: 'name', label: 'Name', type: 'text' }],
      },
    ],
    eventHandlers: [
      defineEventHandler({
        on: 'release.live',
        run: async ({ event }) => {
          released.push(event.payload as Record<string, unknown>)
        },
      }),
      defineEventHandler({
        on: 'release.rolledBack',
        run: async ({ event }) => {
          rolledBack.push(event.payload as Record<string, unknown>)
        },
      }),
    ],
    ...extra,
  }
}

function setupReleased(extra: Partial<CmsConfig> = {}) {
  return setupCms({ publishing: releasedPublishing(), ...base(extra) })
}

describe('released publishing', () => {
  // AC1 — live mode is unchanged. --------------------------------------------
  it('AC1: live mode publishes immediately and disables releases', async () => {
    setupCms({ publishing: livePublishing(), ...base() })
    const saved = await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Hello', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    expect(saved.status).toBe(200)
    expect(await live('post', 'p1')).toEqual({
      published: true,
      title: 'Hello',
    })

    expect((await call('releasesList', {}, { role: 'admin' })).result).toEqual({
      releases: [],
    })
    expect(
      (await call('releasesPending', {}, { role: 'admin' })).result,
    ).toEqual({ changes: [] })
    expect((await call('releasesGoLive', {}, { role: 'admin' })).code).toBe(
      'PUBLISHING_LIVE_MODE',
    )
    expect(
      (await call('releasesRollback', { releaseId: 'x' }, { role: 'admin' }))
        .code,
    ).toBe('PUBLISHING_LIVE_MODE')
  })

  // AC2 — new document, released publish. ------------------------------------
  it('AC2: released publish of a new document stays unpublished and goes pending', async () => {
    setupReleased()
    const saved = await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Hello', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    expect(saved.status).toBe(200)
    // Not publicly readable.
    expect((await live('post', 'p1'))?.published).toBe(false)
    const flags = await pendingFlags('post', 'p1')
    expect(flags.revision).not.toBeNull()
    expect(flags.unpublish).toBe(false)
    const pending = (await call('releasesPending', {}, { role: 'admin' }))
      .result
    expect(pending.changes).toEqual([
      {
        collection: 'post',
        id: 'p1',
        action: 'publish',
        revision: flags.revision,
        previousLiveRevision: null,
      },
    ])
  })

  // AC3 — already-live document keeps serving the old revision. --------------
  it('AC3: released edit+publish keeps serving the old revision; pending points at the new one', async () => {
    setupReleased()
    // Make p1 genuinely live through a first release.
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Old', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    await call('releasesGoLive', {}, { role: 'admin' })
    expect(await live('post', 'p1')).toEqual({ published: true, title: 'Old' })

    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'New', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    // Public read still serves the old revision.
    expect(await live('post', 'p1')).toEqual({ published: true, title: 'Old' })
    const pending = (await call('releasesPending', {}, { role: 'admin' }))
      .result
    expect(pending.changes[0]).toMatchObject({
      collection: 'post',
      id: 'p1',
      action: 'publish',
    })
  })

  // AC4 — unpublish is deferred. ---------------------------------------------
  it('AC4: released unpublish stays live until goLive', async () => {
    setupReleased()
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Live', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    await call('releasesGoLive', {}, { role: 'admin' })
    expect((await live('post', 'p1'))?.published).toBe(true)
    // An unpublish is a save that clears `published`.
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Live', published: false },
        publish: true,
      },
      { role: 'admin' },
    )
    expect((await live('post', 'p1'))?.published).toBe(true)
    expect((await pendingFlags('post', 'p1')).unpublish).toBe(true)
    const pending = (await call('releasesPending', {}, { role: 'admin' }))
      .result
    expect(pending.changes[0]).toMatchObject({ id: 'p1', action: 'unpublish' })
  })

  // AC5/AC6/AC12 — goLive applies, checksums, replaces, audits, emits. -------
  it('AC5+AC6+AC12: goLive applies across collections, verifies checksum, replaces prior, audits and emits', async () => {
    setupReleased()
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Post one', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    await call(
      'save',
      {
        collection: 'author',
        id: 'a1',
        doc: { name: 'Ada', published: true },
        publish: true,
      },
      { role: 'admin' },
    )

    const first = await call('releasesGoLive', {}, { role: 'admin' })
    expect(first.status).toBe(200)
    const release = first.result.release
    expect(release.status).toBe('live')
    expect(release.manifest).toHaveLength(2)
    // Both are now live.
    expect((await live('post', 'p1'))?.published).toBe(true)
    expect((await live('author', 'a1'))?.published).toBe(true)
    // Pending cleared.
    expect(
      (await call('releasesPending', {}, { role: 'admin' })).result.changes,
    ).toEqual([])

    // AC5: the stored checksum equals a recomputed sha256 of the sorted manifest.
    const { createHash } = await import('node:crypto')
    expect(release.checksum).toBe(
      createHash('sha256')
        .update(JSON.stringify(release.manifest))
        .digest('hex'),
    )

    // AC12: exactly one release.live event, attributed via audit to the caller.
    await waitEvents(released, 1)
    expect(released).toHaveLength(1)
    expect(released[0]).toMatchObject({ releaseId: release.id, changeCount: 2 })
    const audit = await (await getStorage()).listAudit()
    expect(
      audit.some((a) => a.action === 'release.publish' && a.actor === 'admin'),
    ).toBe(true)

    // AC6: a second release marks the first replaced.
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Post two', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    const second = await call('releasesGoLive', {}, { role: 'admin' })
    expect(second.status).toBe(200)
    const list = (await call('releasesList', {}, { role: 'admin' })).result
      .releases as Array<any>
    expect(list.find((r) => r.id === release.id)?.status).toBe('replaced')
    expect(list.find((r) => r.id === second.result.release.id)?.status).toBe(
      'live',
    )
  })

  // AC7 — empty release is refused. ------------------------------------------
  it('AC7: goLive with nothing pending throws RELEASE_EMPTY and creates no row', async () => {
    setupReleased()
    const res = await call('releasesGoLive', {}, { role: 'admin' })
    expect(res.code).toBe('RELEASE_EMPTY')
    expect(
      (await call('releasesList', {}, { role: 'admin' })).result.releases,
    ).toEqual([])
  })

  // AC8 — relation-integrity preflight. --------------------------------------
  it('AC8: preflight fails when a relation target is neither live nor in the release', async () => {
    setupReleased()
    // Author exists but is not live and not pending-publish.
    await commitDocument('author', 'a1', { name: 'Ada', published: false })
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Post', author: 'a1', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    const bad = await call('releasesGoLive', {}, { role: 'admin' })
    expect(bad.code).toBe('RELEASE_PREFLIGHT_FAILED')
    expect(JSON.stringify(bad.details)).toContain('author/a1')
    // Nothing applied, pending flags intact.
    expect((await live('post', 'p1'))?.published).toBe(false)
    expect((await pendingFlags('post', 'p1')).revision).not.toBeNull()

    // Add the author to the same release → goLive succeeds.
    await call(
      'save',
      {
        collection: 'author',
        id: 'a1',
        doc: { name: 'Ada', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    const ok = await call('releasesGoLive', {}, { role: 'admin' })
    expect(ok.status).toBe(200)
    expect((await live('post', 'p1'))?.published).toBe(true)
    expect((await live('author', 'a1'))?.published).toBe(true)
  })

  // AC9 — rollback of the latest release. ------------------------------------
  it('AC9: rollback restores pre-release state and leaves unrelated pending untouched', async () => {
    setupReleased()
    // p2 is genuinely live (pre-release content) through an earlier release.
    await call(
      'save',
      {
        collection: 'post',
        id: 'p2',
        doc: { title: 'P2 old', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    await call('releasesGoLive', {}, { role: 'admin' })
    // p1 first published by this release; p2 updated by it.
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'P1 new', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    await call(
      'save',
      {
        collection: 'post',
        id: 'p2',
        doc: { title: 'P2 new', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    const release = (await call('releasesGoLive', {}, { role: 'admin' })).result
      .release
    expect((await live('post', 'p1'))?.published).toBe(true)
    expect((await live('post', 'p2'))?.title).toBe('P2 new')

    // A pending change not in the release.
    await call(
      'save',
      {
        collection: 'post',
        id: 'p3',
        doc: { title: 'P3', published: true },
        publish: true,
      },
      { role: 'admin' },
    )

    const rolled = await call(
      'releasesRollback',
      { releaseId: release.id },
      { role: 'admin' },
    )
    expect(rolled.status).toBe(200)
    expect(rolled.result.release.status).toBe('rolled-back')
    // p1 unpublished again; p2 serves its pre-release content.
    expect((await live('post', 'p1'))?.published).toBe(false)
    expect((await live('post', 'p2'))?.title).toBe('P2 old')
    // p3's pending change is untouched.
    expect((await pendingFlags('post', 'p3')).revision).not.toBeNull()

    await waitEvents(rolledBack, 1)
    expect(rolledBack).toHaveLength(1)
    expect(rolledBack[0]).toMatchObject({ releaseId: release.id })
  })

  // AC10 — rollback guards. --------------------------------------------------
  it('AC10: rollback of a non-latest or unknown release is refused', async () => {
    setupReleased()
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'One', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    const first = (await call('releasesGoLive', {}, { role: 'admin' })).result
      .release
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Two', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    await call('releasesGoLive', {}, { role: 'admin' })

    expect(
      (
        await call(
          'releasesRollback',
          { releaseId: first.id },
          { role: 'admin' },
        )
      ).code,
    ).toBe('RELEASE_NOT_LATEST')
    expect(
      (await call('releasesRollback', { releaseId: 'nope' }, { role: 'admin' }))
        .code,
    ).toBe('RELEASE_NOT_FOUND')
  })

  // AC11 — access. -----------------------------------------------------------
  it('AC11: goLive requires the publish permission', async () => {
    setupReleased()
    await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'One', published: true },
        publish: true,
      },
      { role: 'admin' },
    )
    const viewer = await call('releasesGoLive', {}, { role: 'viewer' })
    expect(viewer.status).toBeGreaterThanOrEqual(401)
    expect(viewer.status).toBeLessThan(404)
    // A publisher can.
    expect((await call('releasesGoLive', {}, { role: 'admin' })).status).toBe(
      200,
    )
  })
})
