import type { CmsSkillManifest } from './types'

/**
 * Identity helper for authoring a {@link CmsSkillManifest}. Preserves literal
 * type inference (via the `const` type parameter) the way other seams in the
 * repo do with `defineCollection`/`defineBlock`/etc, while still statically
 * checking the object against the manifest contract.
 *
 * This lives in its own leaf module — importing only types — so the registry's
 * skill files can author manifests without importing `engine.ts`, which imports
 * the registry back. That cycle (engine → registry → skill files → engine) trips
 * a module-init TDZ (`Cannot access 'formsLeadCaptureSkill' before
 * initialization`) in the bundled package.
 */
export function defineSkill<const T extends CmsSkillManifest>(skill: T): T {
  return skill
}
