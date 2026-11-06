import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { compareFieldDefinitions, dataFieldsSchema } from '@tanstack/cms-core'
import { CORE_SKILLS } from '../registry/index'
import type {
  ApplySkillToBaseOptions,
  ApplySkillToBaseResult,
  ApplySkillToCodeOptions,
  ApplySkillToCodeResult,
  CmsSkillManifest,
  CollectionBlueprint,
  SkillInterfaceProposal,
  SkillRecordProposal,
  SkillSchemaProposal,
} from './types'
import type { JsonValue } from '@tanstack/cms-core'

const PROTECTED_COLLECTIONS = new Set(['shop', 'reports', 'interfaces'])

const DEFINITION_SCAFFOLD = `import { defineCmsDefinition } from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [],
})
`

const RUNTIME_SCAFFOLD = `import { defineCms } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {})
`

export class SkillEngine {
  private readonly skills: Map<string, CmsSkillManifest> = new Map()

  constructor(initialSkills: ReadonlyArray<CmsSkillManifest> = CORE_SKILLS) {
    for (const skill of initialSkills) {
      this.registerSkill(skill)
    }
  }

  registerSkill(skill: CmsSkillManifest): void {
    this.skills.set(skill.id, skill)
    this.skills.set(skill.slug, skill)
  }

  listSkills(): Array<CmsSkillManifest> {
    const unique = new Map<string, CmsSkillManifest>()
    for (const skill of this.skills.values()) {
      unique.set(skill.id, skill)
    }
    return Array.from(unique.values())
  }

  getSkill(idOrSlug: string): CmsSkillManifest | undefined {
    const normalized = idOrSlug.trim()
    return (
      this.skills.get(normalized) ??
      this.skills.get(`@tanstack/skill-${normalized}`) ??
      this.skills.get(normalized.replace(/^@tanstack\/skill-/, ''))
    )
  }

  detectSkillsForWpPlugins(
    pluginsOrShortcodes: ReadonlyArray<string>,
  ): Array<CmsSkillManifest> {
    const matched = new Map<string, CmsSkillManifest>()
    const tokens = pluginsOrShortcodes.map((p) => p.toLowerCase().trim())

    for (const skill of this.listSkills()) {
      for (const wpPlugin of skill.replacesWpPlugins) {
        const needle = wpPlugin.toLowerCase()
        if (
          tokens.some(
            (token) =>
              token === needle ||
              token.includes(needle) ||
              needle.includes(token),
          )
        ) {
          matched.set(skill.id, skill)
          break
        }
      }
    }
    return Array.from(matched.values())
  }

  async applySkillToBase(
    skillId: string,
    options: ApplySkillToBaseOptions = {},
  ): Promise<ApplySkillToBaseResult> {
    const skill = this.getSkill(skillId)
    if (!skill) {
      throw new Error(`Unknown TanStack CMS Integration Skill: "${skillId}"`)
    }

    const schemaProposals: Array<SkillSchemaProposal> = []
    const interfaceProposals: Array<SkillInterfaceProposal> = []
    const recordProposals: Array<SkillRecordProposal> = []

    // 1. Build collection schema proposals
    for (const blueprint of skill.collections) {
      const targetName =
        options.collectionName && skill.collections.length === 1
          ? options.collectionName
          : blueprint.name
      const targetLabel =
        options.collectionLabel && skill.collections.length === 1
          ? options.collectionLabel
          : blueprint.label

      const parsedFields = dataFieldsSchema.parse(blueprint.fields)
      const definition: CollectionBlueprint = {
        ...blueprint,
        name: targetName,
        label: targetLabel,
        fields: parsedFields,
      }

      let draftVersion: number | undefined
      if (options.saveSchemaDraft) {
        const saved = await options.saveSchemaDraft({
          definition,
          expectedVersion: 0,
          expectedDraftVersion: 0,
        })
        draftVersion = saved.draftVersion
      }

      schemaProposals.push({
        collection: targetName,
        action: 'create-collection',
        definition,
        addedFields: definition.fields.map((f) => f.name),
        ...(draftVersion !== undefined ? { draftVersion } : {}),
      })
    }

    // 2. Build field mixin proposals for existing public collections
    if (skill.fieldMixins && options.existingCollections) {
      for (const mixin of skill.fieldMixins) {
        for (const existing of options.existingCollections) {
          if (PROTECTED_COLLECTIONS.has(existing.name)) continue
          if (
            Array.isArray(mixin.targetCollections) &&
            !mixin.targetCollections.includes(existing.name)
          ) {
            continue
          }
          if (existing.fields.some((f) => f.name === mixin.field.name)) {
            continue
          }
          const nextFields = dataFieldsSchema.parse([
            ...existing.fields,
            mixin.field,
          ])
          const diff = compareFieldDefinitions(existing.fields, nextFields)
          if (diff.errors.length > 0) continue

          const updatedDef: CollectionBlueprint = {
            ...existing,
            fields: nextFields,
          }

          let draftVersion: number | undefined
          if (options.saveSchemaDraft) {
            const saved = await options.saveSchemaDraft({
              definition: updatedDef,
              expectedVersion: 1,
              expectedDraftVersion: 0,
            })
            draftVersion = saved.draftVersion
          }

          schemaProposals.push({
            collection: existing.name,
            action: 'add-fields',
            definition: updatedDef,
            addedFields: diff.additions.map((a) => a.path),
            ...(draftVersion !== undefined ? { draftVersion } : {}),
          })
        }
      }
    }

    // 3. Stage persistent scheduled interfaces (2b480c6)
    for (const schedule of skill.schedules ?? []) {
      const targetCol =
        options.collectionName ??
        skill.collections[0]?.name ??
        'form_submissions'
      const definitionJson = JSON.stringify(schedule.definition).replace(
        /form_submissions/g,
        targetCol,
      )
      const rewrittenDefinition = JSON.parse(
        definitionJson,
      ) as typeof schedule.definition

      let pendingId: string | undefined
      if (options.stageWrite) {
        const docPayload: Record<string, JsonValue> = {
          title: schedule.title,
          kind: schedule.kind,
          mode: schedule.mode,
          definition: rewrittenDefinition as JsonValue,
          schedule: schedule.cron ? { cron: schedule.cron } : null,
          published: true,
        }
        const staged = await options.stageWrite({
          collection: 'interfaces',
          docId: schedule.id,
          type: 'create',
          doc: docPayload,
          instruction: `Install persistent interface "${schedule.title}" for ${skill.id}`,
        })
        pendingId = staged.id
      }

      interfaceProposals.push({
        id: schedule.id,
        title: schedule.title,
        kind: schedule.kind,
        mode: schedule.mode,
        cron: schedule.cron ?? null,
        definition: rewrittenDefinition,
        ...(pendingId ? { pendingId } : {}),
      })
    }

    // 4. Optional target page block embed (e.g. formEmbed on /contact)
    if (
      options.targetPageId &&
      skill.uiBlocks?.some((b) => b.name === 'formEmbed')
    ) {
      const formSlug =
        options.formSlug ??
        options.collectionName?.replace(/_/g, '-') ??
        'contact-us'
      const pageDoc: Record<string, JsonValue> = {
        title:
          options.targetPageId.charAt(0).toUpperCase() +
          options.targetPageId.slice(1),
        blocks: [
          {
            _type: 'formEmbed',
            formSlug,
            heading: 'Get in touch',
            submitLabel: 'Send Inquiry',
          },
        ],
        published: true,
      }
      let pendingId: string | undefined
      if (options.stageWrite) {
        const staged = await options.stageWrite({
          collection: 'page',
          docId: options.targetPageId,
          type: 'update',
          doc: pageDoc,
          instruction: `Add formEmbed (${formSlug}) block to /${options.targetPageId} page draft`,
        })
        pendingId = staged.id
      }
      recordProposals.push({
        collection: 'page',
        docId: options.targetPageId,
        type: 'update',
        instruction: `Add formEmbed (${formSlug}) block to /${options.targetPageId} page draft`,
        doc: pageDoc,
        ...(pendingId ? { pendingId } : {}),
      })
    }

    return {
      skillId: skill.id,
      skillSlug: skill.slug,
      status: 'staged_for_review',
      summary: `Staged ${skill.id} for human review (${schemaProposals.length} schema proposal(s), ${interfaceProposals.length} persistent interface(s), ${recordProposals.length} record proposal(s)).`,
      schemaProposals,
      interfaceProposals,
      recordProposals,
      eventsRegistered: skill.events.map((e) => e.id),
      agentToolsExposed: [...skill.agentTools],
    }
  }

  async applySkillToCode(
    skillId: string,
    projectRoot: string,
    options: ApplySkillToCodeOptions = {},
  ): Promise<ApplySkillToCodeResult> {
    const skill = this.getSkill(skillId)
    if (!skill) {
      throw new Error(`Unknown TanStack CMS Integration Skill: "${skillId}"`)
    }

    const filesWritten: Array<string> = []
    const blockComponentsWritten: Array<string> = []
    const srcDir = existsSync(path.join(projectRoot, 'src'))
      ? path.join(projectRoot, 'src')
      : projectRoot

    // 1. Add the collections to the content model: `cms.definition.ts`, or
    // `cms.config.ts` in a one-file app. A new app gets both files.
    const hasModel = (dir: string) =>
      existsSync(path.join(dir, 'cms.definition.ts')) ||
      existsSync(path.join(dir, 'cms.config.ts'))
    const modelDir = [srcDir, projectRoot].find(hasModel) ?? srcDir
    const definitionPath = path.join(modelDir, 'cms.definition.ts')
    const runtimePath = path.join(modelDir, 'cms.config.ts')
    const oneFile = existsSync(runtimePath) && !existsSync(definitionPath)
    const configPath = oneFile ? runtimePath : definitionPath

    const collectionSnippets = skill.collections
      .map((col) => {
        const colName =
          options.collectionName && skill.collections.length === 1
            ? options.collectionName
            : col.name
        return `// Skill: ${skill.id} (${colName})
export const ${colName}Collection = ${JSON.stringify(
          {
            name: colName,
            label: col.label,
            titleField: col.titleField,
            imageField: col.imageField,
            summaryField: col.summaryField,
            bylineField: col.bylineField,
            bodyField: col.bodyField,
            dateField: col.dateField,
            fields: col.fields,
          },
          null,
          2,
        )}`
      })
      .join('\n\n')

    const mixinSnippet = skill.fieldMixins?.length
      ? `// Skill Mixin: ${skill.id}\nexport const ${skill.slug.replace(/-/g, '_')}Mixins = ${JSON.stringify(skill.fieldMixins, null, 2)}`
      : ''

    let cmsConfigUpdated = false
    if (!options.dryRun) {
      mkdirSync(path.dirname(configPath), { recursive: true })
      const existingConfig = existsSync(configPath)
        ? readFileSync(configPath, 'utf8')
        : DEFINITION_SCAFFOLD
      if (!existsSync(runtimePath)) {
        writeFileSync(runtimePath, RUNTIME_SCAFFOLD, 'utf8')
        filesWritten.push(runtimePath)
      }
      if (!existingConfig.includes(skill.id)) {
        const appended = [
          existingConfig.trimEnd(),
          '',
          collectionSnippets,
          mixinSnippet,
          '',
        ]
          .filter(Boolean)
          .join('\n')
        writeFileSync(configPath, appended, 'utf8')
        cmsConfigUpdated = true
        filesWritten.push(configPath)
      }
    } else {
      cmsConfigUpdated = true
      if (!existsSync(runtimePath)) filesWritten.push(runtimePath)
      filesWritten.push(configPath)
    }

    // 2. Write or update src/operations.ts with event handlers & tools
    const opsPath = path.join(srcDir, 'operations.ts')
    let operationsUpdated = false
    const eventHandlersCode = skill.events
      .map((ev) => ev.handlerTemplate.trim())
      .join('\n\n')
    const skillOpsBanner = `// Skill Operations & Event Handlers: ${skill.id}\nexport const ${skill.slug.replace(/-/g, '_')}AgentTools = ${JSON.stringify(skill.agentTools)}\n${eventHandlersCode}\n`

    if (!options.dryRun) {
      mkdirSync(path.dirname(opsPath), { recursive: true })
      const existingOps = existsSync(opsPath)
        ? readFileSync(opsPath, 'utf8')
        : ''
      if (!existingOps.includes(skill.id)) {
        const nextOps = existingOps
          ? `${existingOps.trimEnd()}\n\n${skillOpsBanner}`
          : skillOpsBanner
        writeFileSync(opsPath, nextOps, 'utf8')
        operationsUpdated = true
        filesWritten.push(opsPath)
      }
    } else {
      operationsUpdated = true
      filesWritten.push(opsPath)
    }

    // 3. Write customizable React block components to src/components/blocks/
    for (const block of skill.uiBlocks ?? []) {
      const blockFile = path.join(
        srcDir,
        'components',
        'blocks',
        `${block.name}.tsx`,
      )
      if (!options.dryRun) {
        mkdirSync(path.dirname(blockFile), { recursive: true })
        writeFileSync(blockFile, block.componentTemplate, 'utf8')
      }
      blockComponentsWritten.push(blockFile)
      filesWritten.push(blockFile)
    }

    // 4. Write skill.manifest.json and SKILL.md metadata in .cms/skills/<slug>/
    const skillMetaDir = path.join(projectRoot, '.cms', 'skills', skill.slug)
    const manifestPath = path.join(skillMetaDir, 'skill.manifest.json')
    const markdownPath = path.join(skillMetaDir, 'SKILL.md')
    if (!options.dryRun) {
      mkdirSync(skillMetaDir, { recursive: true })
      const { skillMarkdown, ...manifestJson } = skill
      writeFileSync(
        manifestPath,
        JSON.stringify(manifestJson, null, 2) + '\n',
        'utf8',
      )
      writeFileSync(markdownPath, skillMarkdown, 'utf8')
    }
    filesWritten.push(manifestPath, markdownPath)

    return {
      skillId: skill.id,
      skillSlug: skill.slug,
      filesWritten,
      cmsConfigUpdated,
      operationsUpdated,
      blockComponentsWritten,
    }
  }
}

/**
 * Identity helper for authoring a {@link CmsSkillManifest}. Preserves literal
 * type inference (via the `const` type parameter) the way other seams in the
 * repo do with `defineCollection`/`defineBlock`/etc, while still statically
 * checking the object against the manifest contract.
 */
export function defineSkill<const T extends CmsSkillManifest>(skill: T): T {
  return skill
}

/**
 * Creates a fresh, isolated {@link SkillEngine} instance pre-registered with
 * the official {@link CORE_SKILLS}. Registering additional skills on the
 * returned engine does not leak into any other engine (including the shared
 * default). Prefer this over the module-level {@link defaultSkillEngine} when
 * you need to mutate the skill registry.
 */
export function createSkillEngine(): SkillEngine {
  // Matches the historic default behavior: `new SkillEngine()` pre-registers
  // CORE_SKILLS via the constructor's default argument.
  return new SkillEngine(CORE_SKILLS)
}

/**
 * Shared default engine, lazily created on first use so the module has no
 * eagerly-initialized mutable global.
 *
 * @deprecated Mutating this shared instance (e.g. via `registerSkill`) is
 * global state. Prefer {@link createSkillEngine} for an isolated engine. The
 * read-only convenience functions below (`listSkills`, `getSkill`,
 * `detectSkillsForWpPlugins`, `applySkillToBase`, `applySkillToCode`) remain
 * supported.
 */
let defaultSkillEngineInstance: SkillEngine | undefined

function getDefaultSkillEngine(): SkillEngine {
  if (!defaultSkillEngineInstance) {
    defaultSkillEngineInstance = createSkillEngine()
  }
  return defaultSkillEngineInstance
}

/**
 * The shared default {@link SkillEngine}. Backed by a lazily-created instance.
 *
 * @deprecated Mutating this shared instance is global state. Use
 * {@link createSkillEngine} for an isolated engine instead.
 */
export const defaultSkillEngine: SkillEngine = getDefaultSkillEngine()

export function listSkills(): Array<CmsSkillManifest> {
  return getDefaultSkillEngine().listSkills()
}

export function getSkill(idOrSlug: string): CmsSkillManifest | undefined {
  return getDefaultSkillEngine().getSkill(idOrSlug)
}

export function detectSkillsForWpPlugins(
  pluginsOrShortcodes: ReadonlyArray<string>,
): Array<CmsSkillManifest> {
  return getDefaultSkillEngine().detectSkillsForWpPlugins(pluginsOrShortcodes)
}

export function applySkillToBase(
  skillId: string,
  options?: ApplySkillToBaseOptions,
): Promise<ApplySkillToBaseResult> {
  return getDefaultSkillEngine().applySkillToBase(skillId, options)
}

export function applySkillToCode(
  skillId: string,
  projectRoot: string,
  options?: ApplySkillToCodeOptions,
): Promise<ApplySkillToCodeResult> {
  return getDefaultSkillEngine().applySkillToCode(skillId, projectRoot, options)
}
