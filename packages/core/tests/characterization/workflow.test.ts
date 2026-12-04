import { freshSharedPglite } from '../helpers/shared-pglite'
import { runWorkflowCharacterization } from './workflow-suite'

// Full PGlite semantics (incl. the durable outbox this suite asserts on) on one
// shared in-memory VM — a fresh isolated schema per test instead of 37 separate
// WASM boots.
runWorkflowCharacterization('pglite (shared VM)', () => freshSharedPglite())
