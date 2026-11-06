import { accessContextCodemod } from './access-context'
import { collectionsArray } from './collections-array'
import { createRoutes } from './create-routes'
import { definitionSplit } from './definition-split'
import { explicitRoles } from './explicit-roles'
import { readVerbsCodemod } from './read-verbs'
import type { Codemod } from './lib/harness'

/** Every codemod `pnpm codemod <name>` can run, keyed by name. */
export const CODEMODS: Record<string, Codemod> = {
  [collectionsArray.name]: collectionsArray,
  [accessContextCodemod.name]: accessContextCodemod,
  [createRoutes.name]: createRoutes,
  [definitionSplit.name]: definitionSplit,
  [explicitRoles.name]: explicitRoles,
  [readVerbsCodemod.name]: readVerbsCodemod,
}
