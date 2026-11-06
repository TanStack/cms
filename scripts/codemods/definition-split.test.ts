import { join } from 'node:path'
import { Project } from 'ts-morph'
import { expect, it } from 'vitest'
import * as entry from '../../packages/core/src/definition'
import { DEFINITION_TYPES, DEFINITION_VALUES } from './definition-split'

it('knows every export of @tanstack/cms-core/definition', () => {
  expect([...DEFINITION_VALUES].sort()).toEqual(Object.keys(entry).sort())
  const file = new Project({
    skipAddingFilesFromTsConfig: true,
  }).addSourceFileAtPath(
    join(import.meta.dirname, '../../packages/core/src/definition.ts'),
  )
  const all = [...file.getExportedDeclarations().keys()]
  expect([...DEFINITION_TYPES].sort()).toEqual(
    all.filter((name) => !DEFINITION_VALUES.has(name)).sort(),
  )
})
