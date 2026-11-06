import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runDocumentStateAcceptance } from '@tanstack/cms-core/document-state/acceptance'
import {
  legalReview,
  legalReviewV2,
  legalReviewV2WithoutMigrate,
} from '../../core/tests/document-state/legal-review.xstate'
import { createPostgresStorage } from '../src'
import { newPrefix, pool, url } from './helpers'

runDocumentStateAcceptance(
  'postgres',
  {
    database: () => {
      const prefix = newPrefix()
      return () => createPostgresStorage({ pool: pool!, prefix })
    },
    strategies: { legalReview, legalReviewV2, legalReviewV2WithoutMigrate },
  },
  {
    describe: url ? describe : describe.skip,
    it,
    expect,
    beforeEach,
    afterEach,
  },
)
