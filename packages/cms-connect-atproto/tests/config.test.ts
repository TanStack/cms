import { afterEach, describe, expect, it } from 'vitest'
import {
  isPublishEnabled,
  publishMappingFor,
} from '../src/config'
import { parseAtUri, resolveCredentials } from '../src/client'
import type { AtpConnectorConfig } from '../src/types'

describe('config helpers', () => {
  const config: AtpConnectorConfig = {
    publish: {
      posts: { enabled: true, linkBase: 'https://s.com' },
      drafts: { enabled: false },
      implicit: {},
    },
  }

  it('looks up a publish mapping by collection', () => {
    expect(publishMappingFor(config, 'posts')?.linkBase).toBe('https://s.com')
    expect(publishMappingFor(config, 'missing')).toBeNull()
  })

  it('treats a present mapping as enabled unless explicitly disabled', () => {
    expect(isPublishEnabled(config, 'posts')).toBe(true)
    expect(isPublishEnabled(config, 'implicit')).toBe(true)
    expect(isPublishEnabled(config, 'drafts')).toBe(false)
    expect(isPublishEnabled(config, 'missing')).toBe(false)
  })
})

describe('parseAtUri', () => {
  it('splits an at:// uri into parts', () => {
    expect(parseAtUri('at://did:plc:x/app.bsky.feed.post/abc')).toEqual({
      did: 'did:plc:x',
      collection: 'app.bsky.feed.post',
      rkey: 'abc',
    })
  })

  it('throws on a non-at uri', () => {
    expect(() => parseAtUri('https://x.com')).toThrow()
  })
})

describe('resolveCredentials', () => {
  const saved = { ...process.env }
  afterEach(() => {
    process.env = { ...saved }
  })

  it('prefers config, falls back to env, then default service', () => {
    delete process.env.ATP_SERVICE
    process.env.ATP_APP_PASSWORD = 'envpass'
    const creds = resolveCredentials({ identifier: 'me.bsky.social' })
    expect(creds.service).toBe('https://bsky.social')
    expect(creds.identifier).toBe('me.bsky.social')
    expect(creds.appPassword).toBe('envpass')
  })
})
