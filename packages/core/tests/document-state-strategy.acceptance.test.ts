import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runDocumentStateAcceptance } from '../src/document-state/acceptance'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  legalReview,
  legalReviewV2,
  legalReviewV2WithoutMigrate,
} from './document-state/legal-review.xstate'

const dirs: Array<string> = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

runDocumentStateAcceptance(
  'sqlite (built-in)',
  {
    database: () => {
      const dir = mkdtempSync(join(tmpdir(), 'cms-acceptance-'))
      dirs.push(dir)
      return () => createPgliteStorage({ dataDir: join(dir, 'pglite') })
    },
    strategies: { legalReview, legalReviewV2, legalReviewV2WithoutMigrate },
  },
  { describe, it, expect, beforeEach, afterEach },
)
