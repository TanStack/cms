import { describe, expect, it } from 'vitest'
import {
  createCompatWpDefinition,
  createCompatWpPlugin,
  DEFAULT_IMPORT_ROUTE,
} from '../src/connector'
import { WP_IMPORT_PREVIEW_OP } from '../src/ops'

describe('createCompatWpDefinition', () => {
  it('contributes the import-wizard nav and route', () => {
    const def = createCompatWpDefinition()
    expect(def.name).toBe('compat-wp')
    expect(def.adminNav).toEqual([
      {
        label: 'WP Import',
        to: DEFAULT_IMPORT_ROUTE,
        permission: 'settings.manage',
      },
    ])
    expect(def.adminRoutes).toHaveLength(1)
  })

  it('honours name, label, and route overrides', () => {
    const def = createCompatWpDefinition({
      name: 'wp',
      importLabel: 'Import from WordPress',
      importRoute: '/import/wp',
    })
    expect(def.name).toBe('wp')
    expect(def.adminNav?.[0]).toMatchObject({
      label: 'Import from WordPress',
      to: '/import/wp',
    })
  })
})

describe('createCompatWpPlugin', () => {
  it('wraps a definition and attaches the preview op', () => {
    const def = createCompatWpDefinition()
    const plugin = createCompatWpPlugin(def)
    // The runtime plugin must carry the *same* definition object (defineCms
    // checks this), plus the server op.
    expect(plugin.definition).toBe(def)
    expect(plugin.ops?.map((o) => o.name)).toContain(WP_IMPORT_PREVIEW_OP)
  })

  it('gates the import op on settings.manage', () => {
    const plugin = createCompatWpPlugin(createCompatWpDefinition())
    const op = plugin.ops?.find((o) => o.name === WP_IMPORT_PREVIEW_OP)
    expect(op?.access).toBe('settings.manage')
  })
})
