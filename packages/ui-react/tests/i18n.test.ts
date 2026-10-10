import { describe, expect, it } from 'vitest'
import { adminBasePath, adminPath, defineCms } from '@tanstack/cms-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  adminLocale,
  adminRich,
  adminT,
  defaultAdminMessages,
} from '../src/lib/i18n'

describe('admin messages', () => {
  it('falls back to English and interpolates', () => {
    defineCms({ collections: {}, blockTypes: [] })
    expect(adminT('nav.content')).toBe(defaultAdminMessages['nav.content'])
    expect(adminT('content.selected', { count: 3 })).toBe('3 selected')
    expect(adminLocale()).toBe('en')
  })

  it('uses configured overrides and locale', () => {
    defineCms({
      collections: {},
      blockTypes: [],
      admin: {
        locale: 'de',
        messages: {
          'nav.content': 'Inhalte',
          'content.selected': '{count} ausgewählt',
        },
      },
    })
    expect(adminT('nav.content')).toBe('Inhalte')
    expect(adminT('content.selected', { count: 2 })).toBe('2 ausgewählt')
    expect(adminT('nav.review')).toBe('Review queue')
    expect(adminLocale()).toBe('de')
  })

  it('fills rich placeholders with nodes in the translated order', () => {
    defineCms({
      collections: {},
      blockTypes: [],
      admin: {
        messages: { 'agent.intro': '{reviewQueue} prüft alles. {unknown}' },
      },
    })
    const parts = adminRich('agent.intro', {
      reviewQueue: createElement('a', { href: '/review' }, 'Prüfliste'),
    })
    expect(renderToStaticMarkup(createElement('p', null, parts))).toBe(
      '<p><a href="/review">Prüfliste</a> prüft alles. {unknown}</p>',
    )
  })
})

describe('adminPath', () => {
  it('is a no-op without a base path', () => {
    defineCms({ collections: {}, blockTypes: [] })
    expect(adminPath('/content')).toBe('/content')
  })

  it('normalizes and prefixes the base path', () => {
    defineCms({
      collections: {},
      blockTypes: [],
      admin: { basePath: 'admin/' },
    })
    expect(adminBasePath()).toBe('/admin')
    expect(adminPath('/edit/$collection/$id')).toBe(
      '/admin/edit/$collection/$id',
    )
  })
})
