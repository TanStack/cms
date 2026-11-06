import { collectionsArray } from './collections-array'
import { definitionSplit } from './definition-split'
import { explicitRoles } from './explicit-roles'
import type { Codemod } from './lib/harness'

/** Every codemod `pnpm codemod <name>` can run, keyed by name. */
export const CODEMODS: Record<string, Codemod> = {
  [collectionsArray.name]: collectionsArray,
  [definitionSplit.name]: definitionSplit,
  [explicitRoles.name]: explicitRoles,
}
