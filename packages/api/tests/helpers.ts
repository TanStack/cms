import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineCms } from '@tanstack/cms-core'
import { aiRuntime } from '@tanstack/cms-core/ai'
import { closeStore, getStorage } from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'

const dirs: Array<string> = []

/** Cookie-driven test auth: `cms_mock_role=admin|editor|viewer`. */
export const cookieAuth: NonNullable<CmsConfig['auth']> = {
  getUser: ({ request }) => {
    const role = /cms_mock_role=(\w+)/.exec(
      request.headers.get('cookie') ?? '',
    )?.[1]
    return role ? { id: `u-${role}`, name: role, role } : null
  },
}

export function setupCms(extra: Partial<CmsConfig> = {}): string {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-api-'))
  dirs.push(dataDir)
  const { ai, ...rest } = extra
  defineCms({
    dataDir,
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'cover', label: 'Cover', type: 'image' },
        ],
      },
    ],
    blockTypes: [],
    auth: cookieAuth,
    ...rest,
    // Agent tools need an injected AI runtime; always provide it and let a
    // test's own `ai` (textAdapter / agents) merge on top.
    ai: { runtime: aiRuntime(), ...ai },
  })
  return dataDir
}

export async function cleanup(): Promise<void> {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
}

export function req(
  path: string,
  init: RequestInit & { role?: string } = {},
): Request {
  const { role, headers, ...rest } = init
  const h = new Headers(headers)
  if (role) h.set('cookie', `cms_mock_role=${role}`)
  return new Request(`http://localhost${path}`, { ...rest, headers: h })
}

export const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x03, 0x08, 0x06,
  0x00, 0x00, 0x00,
])

/**
 * Write a new live revision straight to storage, so an open proposal is left
 * stale. Commits through the engine rebase or invalidate it instead.
 */
export async function moveLiveUnder(
  collection: string,
  id: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const storage = await getStorage()
  await storage.transaction(async (tx) => {
    const live = await tx.getDocument(collection, id)
    if (!live) throw new Error(`${collection}/${id} is not live`)
    const { doc, updatedAt, ...index } = live
    await tx.putDocument(
      {
        collection,
        id,
        doc: {
          ...doc,
          ...patch,
          _revision: (doc._revision as number) + 1,
        } as typeof doc,
        updatedAt,
      },
      {
        published: index.published,
        locale: index.locale,
        slug: index.slug,
        title: index.title,
        publishAt: index.publishAt,
        unpublishAt: index.unpublishAt,
        deletedAt: index.deletedAt,
      },
    )
  })
}
