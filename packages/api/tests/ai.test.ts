import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { aiCapabilities, resolveAuthSession, resolveTextAdapter } from '../src'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

describe('AI capabilities', () => {
  it('has no built-in provider, even with provider env keys set', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test')
    vi.stubEnv('GEMINI_API_KEY', 'test')
    try {
      defineCms({ collections: {}, blockTypes: [] })
      expect(await aiCapabilities()).toEqual({ text: false, image: false })
      expect((await resolveAuthSession()).ai).toEqual({
        text: false,
        image: false,
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('uses configured (sync or async) adapters', async () => {
    const text = { kind: 'text' }
    defineCms({
      collections: {},
      blockTypes: [],
      ai: {
        textAdapter: async () => text,
        imageAdapter: () => ({ kind: 'image' }),
      },
    })
    expect(await resolveTextAdapter()).toBe(text)
    expect((await resolveAuthSession()).ai).toEqual({ text: true, image: true })
  })

  it('treats null and throwing factories as not configured', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    defineCms({
      collections: {},
      blockTypes: [],
      ai: {
        textAdapter: () => null,
        imageAdapter: () => {
          throw new Error('no key')
        },
      },
    })
    expect(await aiCapabilities()).toEqual({ text: false, image: false })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('AI ops answer NOT_CONFIGURED without an adapter', async () => {
    setupCms()
    const res = await createCmsApiHandler()(
      req('/api/cms/v1/ops/agentChat', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      }),
    )
    expect(res.status).toBe(501)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'NOT_CONFIGURED',
    )
  })
})
