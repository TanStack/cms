import { formsLeadCaptureSkill } from './forms-lead-capture'
import { seoAutonomousSkill, seoMixinField } from './seo-autonomous'
import { facetedDirectorySkill } from './faceted-directory'
import { redirectsAndBrokenLinksSkill } from './redirects-and-broken-links'
import type { CmsSkillManifest } from '../engine/types'

export {
  formsLeadCaptureSkill,
  seoAutonomousSkill,
  seoMixinField,
  facetedDirectorySkill,
  redirectsAndBrokenLinksSkill,
}

export const CORE_SKILLS: ReadonlyArray<CmsSkillManifest> = [
  formsLeadCaptureSkill,
  seoAutonomousSkill,
  facetedDirectorySkill,
  redirectsAndBrokenLinksSkill,
]
