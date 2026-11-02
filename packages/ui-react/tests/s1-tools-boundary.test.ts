import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as tools from '../src/tools'

const __dirname = dirname(fileURLToPath(import.meta.url))
const routesDir = resolve(__dirname, '../src/routes')

const ADMIN_ROUTE_FILES = [
  'content.tsx',
  'edit.$collection.$id.tsx',
  'review.tsx',
  'agent.tsx',
  'settings.tsx',
]

describe('Seam S1 — Canned Admin is built only on public Headless UI Tools', () => {
  it('exports the full Headless UI Tools primitive set from @tanstack/cms-ui-react/tools', () => {
    expect(tools.AdminShell).toBeTypeOf('function')
    expect(tools.CollectionSection).toBeTypeOf('function')
    expect(tools.columnFields).toBeTypeOf('function')
    expect(tools.defaultSort).toBeTypeOf('function')
    expect(tools.FieldInput).toBeTypeOf('function')
    expect(tools.RelationPicker).toBeTypeOf('function')
    expect(tools.ImageField).toBeTypeOf('function')
    expect(tools.MediaInsert).toBeTypeOf('function')
    expect(tools.LocaleControls).toBeTypeOf('function')
    expect(tools.Diff).toBeTypeOf('function')
    expect(tools.CommentsPanel).toBeTypeOf('function')
    expect(tools.AssigneePanel).toBeTypeOf('function')
    expect(tools.MarkdownEditor).toBeTypeOf('function')
    expect(tools.AgentChat).toBeTypeOf('function')
    expect(tools.InterfaceRenderer).toBeTypeOf('function')
    expect(tools.InterfaceView).toBeTypeOf('function')
    expect(tools.InterfaceBuilder).toBeTypeOf('function')
  })

  it('forbids admin route files from importing private UI components directly from ../components/*', () => {
    for (const file of ADMIN_ROUTE_FILES) {
      const content = readFileSync(resolve(routesDir, file), 'utf8')
      const privateComponentImports = content.match(
        /from\s+['"]\.\.\/components\/[^'"]+['"]/g,
      )
      expect(
        privateComponentImports,
        `${file} must import UI primitives from ../tools, not ../components/*`,
      ).toBeNull()
    }
  })
})
