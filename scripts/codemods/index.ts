import { collectionsArray } from './collections-array'
import { explicitRoles } from './explicit-roles'
import type { Codemod } from './lib/harness'

/** Every codemod `pnpm codemod <name>` can run, keyed by name. */
export const CODEMODS: Record<string, Codemod> = {
  [collectionsArray.name]: collectionsArray,
  [explicitRoles.name]: explicitRoles,
}
