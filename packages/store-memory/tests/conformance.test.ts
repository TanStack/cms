import { describe, expect, it } from 'vitest'
import { runStorageConformance } from '@tanstack/cms-core/storage/conformance'
import { createMemoryStorage } from '../src'

runStorageConformance('memory', () => createMemoryStorage(), {
  describe,
  it,
  expect,
})
