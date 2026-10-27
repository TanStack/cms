import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  listSkills as listCoreSkills,
  proposeSkillInstall,
} from '@tanstack/cms-core/server'
import {
  SkillEngine,
  applySkillToBase,
  applySkillToCode,
  detectSkillsForWpPlugins,
  getSkill,
  listSkills,
} from '../src/index'

const tempDirs: Array<string> = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('@tanstack/cms-skills engine & registry', () => {
  it('registers all Tier-1 Official Core Skills and detects WP plugin replacements', () => {
    const all = listSkills()
    expect(all.map((s) => s.id)).toEqual([
      '@tanstack/skill-forms-lead-capture',
      '@tanstack/skill-seo-autonomous',
      '@tanstack/skill-faceted-directory',
      '@tanstack/skill-redirects-and-broken-links',
      '@tanstack/skill-connect-atproto',
    ])

    expect(getSkill('forms-lead-capture')?.id).toBe(
      '@tanstack/skill-forms-lead-capture',
    )
    expect(getSkill('@tanstack/skill-seo-autonomous')?.slug).toBe(
      'seo-autonomous',
    )

    const detected = detectSkillsForWpPlugins([
      'contact-form-7',
      'wordpress-seo',
      'advanced-custom-fields-pro',
      'redirection',
    ])
    expect(detected.map((s) => s.slug)).toEqual([
      'forms-lead-capture',
      'seo-autonomous',
      'faceted-directory',
      'redirects-and-broken-links',
    ])
  })

  it('stages Reviewed Schema Proposals, persistent schedules, and page drafts via applySkillToBase', async () => {
    const savedDrafts: Array<string> = []
    const stagedWrites: Array<{ collection: string; docId: string }> = []

    const result = await applySkillToBase('forms-lead-capture', {
      collectionName: 'catering_leads',
      collectionLabel: 'Catering Leads',
      targetPageId: 'contact',
      formSlug: 'catering-inquiry',
      saveSchemaDraft: async ({ definition }) => {
        savedDrafts.push(definition.name)
        return { name: definition.name, version: 0, draftVersion: 1 }
      },
      stageWrite: async ({ collection, docId }) => {
        stagedWrites.push({ collection, docId })
        return { id: `pending-${collection}-${docId}`, version: 1 }
      },
    })

    expect(result.status).toBe('staged_for_review')
    expect(result.schemaProposals).toHaveLength(1)
    expect(result.schemaProposals[0]?.collection).toBe('catering_leads')
    expect(result.schemaProposals[0]?.draftVersion).toBe(1)
    expect(savedDrafts).toEqual(['catering_leads'])

    expect(result.interfaceProposals).toHaveLength(1)
    expect(result.interfaceProposals[0]?.id).toBe('leads-weekly-triage')
    expect(result.interfaceProposals[0]?.pendingId).toBe(
      'pending-interfaces-leads-weekly-triage',
    )

    expect(result.recordProposals).toHaveLength(1)
    expect(result.recordProposals[0]?.collection).toBe('page')
    expect(result.recordProposals[0]?.docId).toBe('contact')
    expect(stagedWrites).toEqual([
      { collection: 'interfaces', docId: 'leads-weekly-triage' },
      { collection: 'page', docId: 'contact' },
    ])
  })

  it('injects additive seo field mixins into public collections and skips protected collections', async () => {
    const result = await applySkillToBase('seo-autonomous', {
      existingCollections: [
        {
          name: 'posts',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text', required: true },
          ],
        },
        {
          name: 'shop',
          label: 'Shop',
          titleField: 'name',
          fields: [
            { name: 'name', label: 'Name', type: 'text', required: true },
          ],
        },
      ],
    })

    expect(result.schemaProposals).toHaveLength(1)
    expect(result.schemaProposals[0]?.collection).toBe('posts')
    expect(result.schemaProposals[0]?.action).toBe('add-fields')
    expect(result.schemaProposals[0]?.addedFields).toContain('seo')
    expect(result.interfaceProposals[0]?.id).toBe('seo-autonomous-audit')
  })

  it('scaffolds code mode schemas, event handlers, block components, and manifests via applySkillToCode', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'cms-skill-code-'))
    tempDirs.push(root)

    const codeResult = await applySkillToCode('forms-lead-capture', root)
    expect(codeResult.cmsConfigUpdated).toBe(true)
    expect(codeResult.operationsUpdated).toBe(true)
    expect(codeResult.blockComponentsWritten).toHaveLength(1)

    const configContent = readFileSync(path.join(root, 'cms.config.ts'), 'utf8')
    expect(configContent).toContain('@tanstack/skill-forms-lead-capture')
    expect(configContent).toContain('form_submissionsCollection')

    const opsContent = readFileSync(path.join(root, 'operations.ts'), 'utf8')
    expect(opsContent).toContain('skill.forms_lead_capture.afterCreate')

    const blockFile = path.join(root, 'components', 'blocks', 'formEmbed.tsx')
    expect(existsSync(blockFile)).toBe(true)
    expect(readFileSync(blockFile, 'utf8')).toContain(
      'export function FormBlock',
    )

    const manifestFile = path.join(
      root,
      '.cms',
      'skills',
      'forms-lead-capture',
      'skill.manifest.json',
    )
    expect(existsSync(manifestFile)).toBe(true)
  })

  it('exposes listSkills and proposeSkillInstall tools from @tanstack/cms-core/server', async () => {
    const cf7Skills = listCoreSkills({ wpPlugin: 'contact-form-7' })
    expect(cf7Skills).toHaveLength(1)
    expect(cf7Skills[0]?.slug).toBe('forms-lead-capture')

    const proposal = await proposeSkillInstall({
      skillId: 'forms-lead-capture',
      collectionName: 'catering_leads',
      targetPageId: 'contact',
    })
    expect(proposal.status).toBe('staged_for_review')
    expect(proposal.schemaProposals[0]?.collection).toBe('catering_leads')
    expect(proposal.recordProposals[0]?.docId).toBe('contact')

    const engine = new SkillEngine()
    await expect(engine.applySkillToBase('non-existent')).rejects.toThrow(
      /Unknown TanStack CMS Integration Skill/,
    )
  })
})
