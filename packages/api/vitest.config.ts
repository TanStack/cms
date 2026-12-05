import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

// Tests split across two storage backends (see packages/core/vitest.config.ts).
// Most API tests only exercise the storage contract and run against the
// Map-backed in-memory adapter; the files below need Postgres-only capabilities
// the in-memory adapter omits (API keys, editorial comments, transactional
// outbox / durable event emission, schema-version reporting), confirmed by
// running the suite on memory and keeping exactly the files that failed.
const pgliteOnly = [
  'tests/access.test.ts', // ApiKeyOps
  'tests/collaboration.test.ts', // CommentOps
  'tests/collaboration-ops.test.ts', // CommentOps
  'tests/contract/s3-s5-contract.test.ts', // ApiKeyOps/MCP harness
  'tests/hardening.test.ts', // API-key rate limiting
  'tests/health.test.ts', // schemaStatus + webhook outbox
  'tests/ops.test.ts', // ApiKeyOps + UserRoleOps
  'tests/releases.test.ts', // durable event emission on goLive/rollback
]

const shared = {
  dir: './',
  watch: false,
  environment: 'node' as const,
  testTimeout: 60_000,
  hookTimeout: 60_000,
}

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      // Start server functions need a request context; the E2E suite covers them.
      exclude: ['src/start.ts', 'src/images.ts'],
      thresholds: {
        statements: 88,
        branches: 73,
        functions: 90,
        lines: 88,
      },
    },
    projects: [
      {
        test: {
          ...shared,
          name: `${packageJson.name} (memory)`,
          setupFiles: ['@tanstack/cms-store-memory/testing'],
          include: ['tests/**/*.test.ts'],
          exclude: pgliteOnly,
        },
      },
      {
        test: {
          ...shared,
          name: `${packageJson.name} (pglite)`,
          setupFiles: ['@tanstack/cms-store-postgres/testing'],
          include: pgliteOnly,
        },
      },
    ],
  },
})
