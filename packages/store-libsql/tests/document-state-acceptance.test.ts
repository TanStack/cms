import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runDocumentStateAcceptance } from '@tanstack/cms-core/document-state/acceptance'
import {
  legalReview,
  legalReviewV2,
  legalReviewV2WithoutMigrate,
} from '../../core/tests/document-state/legal-review.xstate'
import { createLibsqlStorage } from '../src'

const dirs: Array<string> = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

runDocumentStateAcceptance(
  'libsql (local file)',
  {
    database: () => {
      const dir = mkdtempSync(join(tmpdir(), 'cms-libsql-acceptance-'))
      dirs.push(dir)
      const url = `file:${join(dir, 'cms.db')}`
      return () => createLibsqlStorage({ url })
    },
    strategies: { legalReview, legalReviewV2, legalReviewV2WithoutMigrate },
  },
  { describe, it, expect, beforeEach, afterEach },
)
