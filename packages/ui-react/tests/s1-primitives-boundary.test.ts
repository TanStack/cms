import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as primitives from '../src/primitives'

const __dirname = dirname(fileURLToPath(import.meta.url))
const routesDir = resolve(__dirname, '../src/routes')
const pkg = JSON.parse(
  readFileSync(resolve(__dirname, '../package.json'), 'utf8'),
) as {
  exports: Record<string, unknown>
  publishConfig: { exports: Record<string, unknown> }
}

const ADMIN_ROUTE_FILES = [
  'content.tsx',
  'edit.$collection.$id.tsx',
  'review.tsx',
  'agent.tsx',
  'settings.tsx',
]

describe('Seam S1 — Canned Admin is built only on public Headless UI Primitives', () => {
  it('exports the full primitive set from @tanstack/cms-ui-react/primitives', () => {
    expect(primitives.AdminShell).toBeTypeOf('function')
    expect(primitives.CommandPalette).toBeTypeOf('function')
    expect(primitives.CollectionSection).toBeTypeOf('function')
    expect(primitives.columnFields).toBeTypeOf('function')
    expect(primitives.defaultSort).toBeTypeOf('function')
    expect(primitives.FieldInput).toBeTypeOf('function')
    expect(primitives.DocForm).toBeTypeOf('function')
    expect(primitives.useDocForm).toBeTypeOf('function')
    expect(primitives.docPatch).toBeTypeOf('function')
    expect(primitives.RelationPicker).toBeTypeOf('function')
    expect(primitives.ImageField).toBeTypeOf('function')
    expect(primitives.MediaInsert).toBeTypeOf('function')
    expect(primitives.LocaleControls).toBeTypeOf('function')
    expect(primitives.Diff).toBeTypeOf('function')
    expect(primitives.CommentsPanel).toBeTypeOf('function')
    expect(primitives.AssigneePanel).toBeTypeOf('function')
    expect(primitives.MarkdownEditor).toBeTypeOf('function')
    expect(primitives.AgentChat).toBeTypeOf('function')
    expect(primitives.InterfaceRenderer).toBeTypeOf('function')
    expect(primitives.InterfaceView).toBeTypeOf('function')
    expect(primitives.InterfaceBuilder).toBeTypeOf('function')
  })

  it('injects picker search through props, not search contexts', () => {
    expect(primitives).not.toHaveProperty('RelationSearchContext')
    expect(primitives).not.toHaveProperty('PaletteSearchContext')
  })

  it('ships the entry point as ./primitives with no ./tools alias', () => {
    expect(pkg.exports['./primitives']).toBe('./src/primitives.ts')
    expect(pkg.publishConfig.exports['./primitives']).toBeDefined()
    expect(pkg.exports).not.toHaveProperty('./tools')
    expect(pkg.publishConfig.exports).not.toHaveProperty('./tools')
  })

  it('forbids admin route files from importing private UI components directly from ../components/*', () => {
    for (const file of ADMIN_ROUTE_FILES) {
      const content = readFileSync(resolve(routesDir, file), 'utf8')
      const privateComponentImports = content.match(
        /from\s+['"]\.\.\/components\/[^'"]+['"]/g,
      )
      expect(
        privateComponentImports,
        `${file} must import UI primitives from ../primitives, not ../components/*`,
      ).toBeNull()
    }
  })

  it('renders documents through DocForm: no admin route renders FieldInput per field', () => {
    for (const file of ADMIN_ROUTE_FILES) {
      const content = readFileSync(resolve(routesDir, file), 'utf8')
      expect(content, `${file} must render fields with DocForm`).not.toMatch(
        /\bFieldInput\b/,
      )
    }
    const editor = readFileSync(
      resolve(routesDir, 'edit.$collection.$id.tsx'),
      'utf8',
    )
    expect(editor).toMatch(/<DocForm\b/)
    // Field read/write access and `showWhen` are DocForm's job.
    expect(editor).not.toMatch(
      /\b(canReadField|canWriteField|isFieldVisible)\b/,
    )
  })
})
