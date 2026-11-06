import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeStore, commitDocument, systemContext, getAs } from '../src/server'
import { defineCms } from '../src/config'
import {
  SLOW_HOOK_MS,
  resetSlowHookWarnings,
} from '../src/server/store/internal'
import type { CollectionHooks } from '../src/index'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('dev-mode slow-hook warning', () => {
  const tempDirs: Array<string> = []

  afterEach(async () => {
    vi.unstubAllEnvs()
    resetSlowHookWarnings()
    await closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setup(hooks: CollectionHooks) {
    const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-slow-hooks-'))
    tempDirs.push(dataDir)
    const warnings: Array<string> = []
    defineCms({
      dataDir,
      logger: {
        warn: (message: string) => warnings.push(message),
        error: () => {},
      },
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
          hooks,
        },
      ],
      blockTypes: [],
      events: { dispatch: 'manual' },
    })
    return () => warnings.filter((w) => w.includes('[tanstack-cms] Hook '))
  }

  it('warns once per hook when a hook exceeds the guideline', async () => {
    const hookWarnings = setup({
      preValidate: async () => {
        await sleep(SLOW_HOOK_MS + 30)
      },
    })
    await commitDocument('post', 'a', { title: 'A' })
    await commitDocument('post', 'b', { title: 'B' })
    expect(hookWarnings()).toHaveLength(1)
    expect(hookWarnings()[0]).toContain('post.preValidate')
    expect(hookWarnings()[0]).toContain(`guideline: ${SLOW_HOOK_MS}ms`)
    expect(hookWarnings()[0]).toContain('defineEventHandler')
  })

  it('tracks each stage separately, including reads and deprecated post-commit hooks', async () => {
    const hookWarnings = setup({
      postRead: async ({ doc }) => {
        await sleep(SLOW_HOOK_MS + 30)
        return doc
      },
      afterChange: async () => {
        await sleep(SLOW_HOOK_MS + 30)
      },
    })
    await commitDocument('post', 'a', { title: 'A' })
    await getAs(systemContext('test'), {
      collection: 'post',
      id: 'a',
      staged: false,
      populate: false,
    })
    await getAs(systemContext('test'), {
      collection: 'post',
      id: 'a',
      staged: false,
      populate: false,
    })
    const stages = hookWarnings().map((w) => /Hook (\S+) took/.exec(w)?.[1])
    expect(stages.sort()).toEqual(['post.afterChange', 'post.postRead'])
  })

  it('stays quiet for fast hooks', async () => {
    const hookWarnings = setup({
      preValidate: ({ doc }) => ({ ...doc, title: String(doc.title).trim() }),
      postRead: ({ doc }) => doc,
    })
    await commitDocument('post', 'a', { title: ' A ' })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('A')
    expect(hookWarnings()).toEqual([])
  })

  it('warns even when the slow hook throws', async () => {
    const hookWarnings = setup({
      postValidate: async () => {
        await sleep(SLOW_HOOK_MS + 30)
        throw new Error('veto')
      },
    })
    await expect(commitDocument('post', 'a', { title: 'A' })).rejects.toThrow(
      'veto',
    )
    expect(hookWarnings()).toHaveLength(1)
    expect(hookWarnings()[0]).toContain('post.postValidate')
  })

  it('does not time hooks in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const hookWarnings = setup({
      preValidate: async () => {
        await sleep(SLOW_HOOK_MS + 30)
      },
    })
    await commitDocument('post', 'a', { title: 'A' })
    expect(hookWarnings()).toEqual([])
  })
})
