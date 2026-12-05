import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runDocumentStateAcceptance } from '../src/document-state/acceptance'
import { sharedPglitePersistent } from './helpers/shared-pglite'
import {
  legalReview,
  legalReviewV2,
  legalReviewV2WithoutMigrate,
} from './document-state/legal-review.xstate'

// Full PGlite on one shared in-memory VM; `sharedPglitePersistent` gives each
// test its own schema that survives re-open (the acceptance suite reopens the
// same database to exercise strategy migration), without a WASM boot per test.
runDocumentStateAcceptance(
  'pglite (shared VM)',
  {
    database: () => sharedPglitePersistent(),
    strategies: { legalReview, legalReviewV2, legalReviewV2WithoutMigrate },
  },
  { describe, it, expect, beforeEach, afterEach },
)
