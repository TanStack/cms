import { describe, expect, it } from 'vitest'
import { createCms } from '@tanstack/cms-core'
import { defineCmsDefinition } from '@tanstack/cms-core/definition'
import { createAtprotoConnector } from '../src/connector'
import type {
  EventHandlerDefinition,
  ResolvedCmsConfig,
} from '@tanstack/cms-core'

function handlerById(
  handlers: ReadonlyArray<EventHandlerDefinition> | undefined,
  id: string,
): EventHandlerDefinition | undefined {
  return handlers?.find((h) => h.id === id)
}

describe('createAtprotoConnector', () => {
  it('returns a plugin with a default name and no handlers for empty config', () => {
    const plugin = createAtprotoConnector()
    expect(plugin.name).toBe('atproto')
    expect(plugin.eventHandlers ?? []).toHaveLength(0)
  })

  it('goes in the runtime config without a definition entry', () => {
    const plugin = createAtprotoConnector({
      publish: { post: { enabled: true } },
    })
    const cms = createCms(defineCmsDefinition({ collections: [] }), {
      blockTypes: [],
      plugins: [plugin],
    })
    const { eventHandlers } = cms.config as ResolvedCmsConfig
    expect(eventHandlers?.map((h) => h.id)).toEqual(['atproto:publish:post'])
  })

  it('honors a custom plugin name', () => {
    const plugin = createAtprotoConnector({ name: 'bsky' })
    expect(plugin.name).toBe('bsky')
  })

  it('registers one document.published handler per enabled collection', () => {
    const plugin = createAtprotoConnector({
      publish: {
        post: { enabled: true, linkBase: 'https://site.com/blog' },
        note: { enabled: true },
        draft: { enabled: false },
      },
    })
    const handlers = plugin.eventHandlers ?? []
    const post = handlerById(handlers, 'atproto:publish:post')
    const note = handlerById(handlers, 'atproto:publish:note')

    expect(post).toBeDefined()
    expect(post!.on).toBe('document.published')
    expect(post!.collection).toBe('post')
    expect(typeof post!.run).toBe('function')

    expect(note).toBeDefined()
    // A disabled collection registers no handler.
    expect(handlerById(handlers, 'atproto:publish:draft')).toBeUndefined()
    // Only the two enabled collections, no cron (no sync sources).
    expect(handlers).toHaveLength(2)
  })

  it('publish handler skips inbound documents (loop prevention)', () => {
    const plugin = createAtprotoConnector({
      publish: { post: { enabled: true } },
    })
    const post = handlerById(plugin.eventHandlers, 'atproto:publish:post')!
    expect(post.where).toBeTypeOf('function')
    expect(post.where!({ payload: { source: 'inbound' } } as never)).toBe(false)
    expect(post.where!({ payload: { source: 'outbound' } } as never)).toBe(true)
  })

  it('registers a single cron handler when sync sources are configured', () => {
    const plugin = createAtprotoConnector({
      sync: [
        { actor: 'alice.bsky.social', collection: 'atproto_posts' },
        { actor: 'bob.bsky.social', collection: 'atproto_posts' },
      ],
    })
    const handlers = plugin.eventHandlers ?? []
    const cron = handlerById(handlers, 'atproto:sync')

    expect(handlers).toHaveLength(1)
    expect(cron).toBeDefined()
    expect(cron!.on).toBe('cron')
    expect(cron!.schedule).toBe('*/15 * * * *')
    expect(typeof cron!.run).toBe('function')
  })

  it('honors a custom sync schedule', () => {
    const plugin = createAtprotoConnector({
      syncSchedule: '0 * * * *',
      sync: [{ actor: 'alice.bsky.social', collection: 'atproto_posts' }],
    })
    const cron = handlerById(plugin.eventHandlers, 'atproto:sync')!
    expect(cron.schedule).toBe('0 * * * *')
  })

  it('registers both publish and cron handlers together', () => {
    const plugin = createAtprotoConnector({
      publish: { post: { enabled: true } },
      sync: [{ actor: 'alice.bsky.social', collection: 'atproto_posts' }],
    })
    const handlers = plugin.eventHandlers ?? []
    expect(handlers).toHaveLength(2)
    expect(handlerById(handlers, 'atproto:publish:post')).toBeDefined()
    expect(handlerById(handlers, 'atproto:sync')).toBeDefined()
  })
})
