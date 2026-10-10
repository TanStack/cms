import { describe, expect, it } from 'vitest'
import { runStorageConformance } from '@tanstack/cms-core/storage/conformance'
import { createStorage, url } from './helpers'

runStorageConformance('postgres', createStorage, {
  describe: url ? describe : describe.skip,
  it,
  expect,
})
