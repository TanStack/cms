import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  PREVIEW_TOKEN_PREFIX,
  closeStore,
  commitDocument,
  createPreviewToken,
  revokePreviewToken,
  saveDraft,
  verifyPreviewToken,
  systemContext,
  readDocumentWithPendingAs,
} from '../src/server'

const tempDirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cms-preview-tokens-'))
  tempDirs.push(dir)
  defineCms({
    dataDir: dir,
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'body', label: 'Body', type: 'markdown' },
          { name: 'published', label: 'Published', type: 'boolean' },
        ],
      },
    ],
    blockTypes: [],
  })
}

describe('preview tokens', () => {
  it('mints a hashed, prefixed, single-document token and verifies it', async () => {
    setup()
    await commitDocument('post', 'hello', { title: 'Hello', published: true })

    const { token, record } = await createPreviewToken({
      collection: 'post',
      docId: 'hello',
    })

    expect(token.startsWith(PREVIEW_TOKEN_PREFIX)).toBe(true)
    expect(record.collection).toBe('post')
    expect(record.docId).toBe('hello')
    // The record never carries the plaintext or its hash.
    expect(JSON.stringify(record)).not.toContain(token)

    const ok = await verifyPreviewToken(token, 'post', 'hello')
    expect(ok.ok).toBe(true)
  })

  it('rejects an unknown or malformed token', async () => {
    setup()
    await commitDocument('post', 'hello', { title: 'Hello' })

    expect((await verifyPreviewToken('nope', 'post', 'hello')).ok).toBe(false)
    expect(
      await verifyPreviewToken(`${PREVIEW_TOKEN_PREFIX}bogus`, 'post', 'hello'),
    ).toEqual({ ok: false, reason: 'unknown' })
    expect((await verifyPreviewToken(null, 'post', 'hello')).ok).toBe(false)
  })

  it('rejects a token presented for a different document', async () => {
    setup()
    await commitDocument('post', 'hello', { title: 'Hello' })
    await commitDocument('post', 'other', { title: 'Other' })

    const { token } = await createPreviewToken({
      collection: 'post',
      docId: 'hello',
    })

    // Wrong id and wrong collection both fail as a mismatch.
    expect(await verifyPreviewToken(token, 'post', 'other')).toEqual({
      ok: false,
      reason: 'doc-mismatch',
    })
    expect(await verifyPreviewToken(token, 'page', 'hello')).toEqual({
      ok: false,
      reason: 'doc-mismatch',
    })
  })

  it('expires a token once its lifetime has passed', async () => {
    setup()
    await commitDocument('post', 'hello', { title: 'Hello' })

    const { token } = await createPreviewToken({
      collection: 'post',
      docId: 'hello',
      ttlMs: 1,
    })
    await new Promise((r) => setTimeout(r, 5))
    expect(await verifyPreviewToken(token, 'post', 'hello')).toEqual({
      ok: false,
      reason: 'expired',
    })
  })

  it('revokes a token by id', async () => {
    setup()
    await commitDocument('post', 'hello', { title: 'Hello' })

    const { token, record } = await createPreviewToken({
      collection: 'post',
      docId: 'hello',
    })
    expect((await verifyPreviewToken(token, 'post', 'hello')).ok).toBe(true)

    expect(await revokePreviewToken(record.id)).toBe(true)
    expect(await verifyPreviewToken(token, 'post', 'hello')).toEqual({
      ok: false,
      reason: 'revoked',
    })
    // Revoking an unknown id reports no match.
    expect(await revokePreviewToken('does-not-exist')).toBe(false)
  })

  it('resolves the draft/pending version of a published document (read-only)', async () => {
    setup()
    await commitDocument('post', 'hello', {
      title: 'Live title',
      body: 'live',
      published: true,
    })
    // Stage a draft of the published document.
    await saveDraft('post', 'hello', {
      title: 'Draft title',
      body: 'draft',
      published: true,
    })

    const { token } = await createPreviewToken({
      collection: 'post',
      docId: 'hello',
    })
    const verified = await verifyPreviewToken(token, 'post', 'hello')
    expect(verified.ok).toBe(true)

    const pending = await readDocumentWithPendingAs(
      systemContext('test'),
      'post',
      'hello',
    )
    expect(pending.isPending).toBe(true)
    expect(pending.doc?.title).toBe('Draft title')
    expect(pending.livePublished).toBe(true)
  })
})
