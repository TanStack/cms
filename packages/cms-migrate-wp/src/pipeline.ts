import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { emptyDoc } from '@tanstack/cms-core'
import {
  applySkillToBase,
  applySkillToCode,
  detectSkillsForWpPlugins,
} from '@tanstack/cms-skills'
import { parseWxrToIr } from './ingest/wxr-stream'
import { crawlWpRestApi } from './ingest/rest-crawler'
import { deSoupWpContent, extractElementorDataHtml } from './ast/de-souper'
import { rehostWpMedia } from './media/rehoster'
import {
  inferSchemasFromWpEntities,
  isIgnoredWpMetaKey,
} from './schema-infer/infer'
import {
  compileRedirects,
  computeNewRoutePath,
  extractSeoMetadata,
} from './seo-router/redirects'
import type { DataField, JsonValue } from '@tanstack/cms-core'
import type { ApplySkillToBaseResult } from '@tanstack/cms-skills'
import type {
  EvacuateWpOptions,
  EvacuateWpResult,
  EvacuationProgressStep,
  MigratedDocument,
} from './types'

function coerceValueForField(
  rawVal: unknown,
  field: DataField,
  attachmentIdToUrl: ReadonlyMap<number, string>,
  entitySlugById: ReadonlyMap<number, string>,
): JsonValue {
  if (rawVal === undefined || rawVal === null) {
    if (field.defaultValue !== undefined) return field.defaultValue
    if (field.type === 'array' || field.type === 'multiselect') return []
    if (field.type === 'group') return {}
    if (field.type === 'boolean') return false
    if (field.type === 'number') return 0
    return ''
  }

  if (field.type === 'url') {
    const num = Number(rawVal)
    if (!Number.isNaN(num) && attachmentIdToUrl.has(num)) {
      return attachmentIdToUrl.get(num) ?? ''
    }
    return String(rawVal)
  }

  if (field.type === 'number') {
    const n = Number(rawVal)
    return Number.isFinite(n) ? n : 0
  }

  if (field.type === 'boolean') {
    if (typeof rawVal === 'boolean') return rawVal
    return rawVal === '1' || rawVal === 1 || rawVal === 'true'
  }

  if (field.type === 'array' && field.fields) {
    if (!Array.isArray(rawVal)) return []
    return rawVal
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object' && !Array.isArray(item),
      )
      .map((item) => {
        const out: Record<string, JsonValue> = {}
        for (const subField of field.fields ?? []) {
          out[subField.name] = coerceValueForField(
            item[subField.name],
            subField,
            attachmentIdToUrl,
            entitySlugById,
          )
        }
        return out
      })
  }

  if (field.type === 'group' && field.fields) {
    const obj =
      rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)
        ? (rawVal as Record<string, unknown>)
        : {}
    const out: Record<string, JsonValue> = {}
    for (const subField of field.fields) {
      out[subField.name] = coerceValueForField(
        obj[subField.name],
        subField,
        attachmentIdToUrl,
        entitySlugById,
      )
    }
    return out
  }

  if (field.type === 'multiselect') {
    if (Array.isArray(rawVal)) {
      return rawVal.map((v) => {
        const str = String(v).trim()
        const num = Number.parseInt(str, 10)
        if (!Number.isNaN(num) && entitySlugById.has(num)) {
          return entitySlugById.get(num) ?? str
        }
        return str
      })
    }
    return typeof rawVal === 'string' && rawVal.trim() ? [rawVal.trim()] : []
  }

  if (field.type === 'select') {
    const rawStr = String(rawVal).trim()
    const num = Number.parseInt(rawStr, 10)
    const str =
      !Number.isNaN(num) && entitySlugById.has(num)
        ? (entitySlugById.get(num) ?? rawStr)
        : rawStr
    const allowed = (field.options ?? []).map((o) =>
      typeof o === 'string' ? o : o.value,
    )
    if (allowed.includes(str)) return str
    return allowed[0] ?? str
  }

  const rawStr = String(rawVal)
  if (/^\d+$/.test(rawStr.trim())) {
    const num = Number.parseInt(rawStr.trim(), 10)
    if (entitySlugById.has(num)) {
      return entitySlugById.get(num) ?? rawStr
    }
  }
  return rawStr
}

function buildAutoMetaDescription(title: string, markdown: string): string {
  const plain = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain.length >= 20) {
    return plain.slice(0, 155).trim()
  }
  return `Learn more about ${title}.`.slice(0, 155)
}

export async function evacuateWordPress(
  options: EvacuateWpOptions,
): Promise<EvacuateWpResult> {
  if (!options.wxr && !options.url) {
    throw new Error(
      'evacuateWordPress requires either `wxr` (XML content/file path) or `url` (WordPress site URL).',
    )
  }

  const steps: Array<EvacuationProgressStep> = []
  const recordStep = (step: EvacuationProgressStep) => {
    steps.push(step)
    options.onProgress?.(step)
  }

  if (options.outDir) {
    mkdirSync(options.outDir, { recursive: true })
  }

  // Stage 1: Streaming IR Extraction
  const jsonlPath = options.outDir
    ? path.join(options.outDir, 'wp-ir.jsonl')
    : undefined
  const { site, entities } = options.wxr
    ? await parseWxrToIr(options.wxr, { jsonlOutputPath: jsonlPath })
    : await crawlWpRestApi({
        url: options.url ?? '',
        fetchFn: options.fetchFn,
      })

  if (jsonlPath && !options.wxr) {
    writeFileSync(
      jsonlPath,
      entities.map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8',
    )
  }

  recordStep({
    stage: 'ingest',
    message: `Ingested ${entities.length} WordPress IR entities from ${site.title || options.url || 'WXR export'}.`,
    count: entities.length,
  })

  // Stage 2c: Media Re-Hoster
  const {
    assets: rehostedMedia,
    urlMap,
    attachmentIdToUrl,
  } = await rehostWpMedia(entities, {
    uploadsDir: options.uploadsDir,
    fetchFn: options.fetchFn,
    loadMediaBytes: options.loadMediaBytes,
    uploadMediaBytes: options.uploadMediaBytes,
  })

  recordStep({
    stage: 'media-rehost',
    message: `Processed ${rehostedMedia.length} media assets with SHA-256 deduplication.`,
    count: rehostedMedia.length,
  })

  // Stage 2a: Schema Inference & ACF Reverse-Engineering
  const inferredSchemas = inferSchemasFromWpEntities(
    entities,
    site.acfFieldGroups,
  )

  recordStep({
    stage: 'schema-infer',
    message: `Inferred ${inferredSchemas.collections.length} collection schema(s): ${inferredSchemas.collections.map((c) => c.collectionName).join(', ')}.`,
    count: inferredSchemas.collections.length,
  })

  // Stage 2b & Stage 3: Content De-Souper + Shortcode Interception + SEO & 301 Redirects
  const redirects = compileRedirects(entities)
  const documents: Array<MigratedDocument> = []
  const seoAuditProposals: Array<
    NonNullable<MigratedDocument['seoAuditProposal']>
  > = []
  const triggeredPluginSlugs = new Set<string>(site.detectedPlugins)
  const shortcodeTargetPages = new Map<
    string,
    { pageId: string; formSlug: string }
  >()

  let siteOrigin: string | undefined
  if (site.link) {
    try {
      siteOrigin = new URL(site.link).origin
    } catch {
      siteOrigin = undefined
    }
  }

  const entitySlugById = new Map<number, string>()
  for (const entity of entities) {
    if (entity.postType !== 'attachment' && entity.wpId && entity.slug) {
      entitySlugById.set(entity.wpId, entity.slug)
    }
  }

  for (const colSchema of inferredSchemas.collections) {
    if (colSchema.postType === 'wpcf7_contact_form') {
      continue
    }
    const colEntities = entities.filter(
      (e) => e.postType === colSchema.postType,
    )
    const fieldMap = new Map(colSchema.fields.map((f) => [f.name, f]))

    for (const entity of colEntities) {
      let combinedRawHtml = entity.rawContent
      if (entity.meta._elementor_data) {
        const elHtml = extractElementorDataHtml(entity.meta._elementor_data)
        if (elHtml && !combinedRawHtml.includes(elHtml)) {
          combinedRawHtml = combinedRawHtml
            ? `${combinedRawHtml}\n\n${elHtml}`
            : elHtml
        }
      }

      const deSouped = deSoupWpContent(combinedRawHtml, {
        mediaUrlMap: urlMap,
        attachmentUrlById: attachmentIdToUrl,
        siteOrigin,
      })

      for (const trigger of deSouped.skillTriggers) {
        triggeredPluginSlugs.add(trigger.pluginSlug)
        if (entity.postType === 'page') {
          shortcodeTargetPages.set(trigger.skillId, {
            pageId: entity.slug,
            formSlug: String(trigger.block.formSlug ?? 'contact-us'),
          })
        }
      }

      const seoMeta = extractSeoMetadata(entity, {
        siteTitle: site.title,
        attachmentIdToUrl,
      })

      const baseDoc = emptyDoc({
        name: colSchema.collectionName,
        label: colSchema.label,
        titleField: colSchema.titleField,
        fields: colSchema.fields,
      }) as Record<string, JsonValue>

      baseDoc.title = entity.title || entity.slug
      baseDoc.wpSlug = `/${entity.slug.replace(/^\/+/, '')}`
      baseDoc.excerpt = entity.excerpt
      baseDoc.body = deSouped.markdown
      baseDoc.author = entity.authorName ?? entity.authorEmail
      baseDoc.published = entity.status === 'publish'

      if (fieldMap.has('publishedDate') && entity.publishedAt) {
        baseDoc.publishedDate = entity.publishedAt
      }

      if (
        fieldMap.has('featuredImage') &&
        entity.meta._thumbnail_id !== undefined
      ) {
        const thumbId = Number(entity.meta._thumbnail_id)
        const resolvedThumb = attachmentIdToUrl.get(thumbId)
        if (resolvedThumb) {
          baseDoc.featuredImage = resolvedThumb
        }
      }

      // Taxonomies
      if (fieldMap.has('categories')) {
        baseDoc.categories = entity.taxonomies
          .filter((t) => t.domain === 'category')
          .map((t) => t.slug)
      }
      if (fieldMap.has('tags')) {
        baseDoc.tags = entity.taxonomies
          .filter((t) => t.domain === 'post_tag')
          .map((t) => t.slug)
      }
      for (const tax of entity.taxonomies) {
        if (tax.domain !== 'category' && tax.domain !== 'post_tag') {
          const taxField = tax.domain
            .replace(/[^A-Za-z0-9_]+/g, '_')
            .replace(/^[^A-Za-z]+/, '')
          if (fieldMap.has(taxField)) {
            const current = Array.isArray(baseDoc[taxField])
              ? (baseDoc[taxField] as Array<JsonValue>)
              : []
            if (!current.includes(tax.slug)) {
              baseDoc[taxField] = [...current, tax.slug]
            }
          }
        }
      }

      // Custom / ACF meta fields
      for (const [rawKey, rawVal] of Object.entries(entity.meta)) {
        if (isIgnoredWpMetaKey(rawKey)) continue
        const cleanKey = rawKey
          .replace(/[^A-Za-z0-9_]+/g, '_')
          .replace(/^[^A-Za-z]+/, '')
          .slice(0, 60)
        const fieldDef = fieldMap.get(cleanKey)
        if (fieldDef) {
          baseDoc[cleanKey] = coerceValueForField(
            rawVal,
            fieldDef,
            attachmentIdToUrl,
            entitySlugById,
          )
        }
      }

      // SEO group
      const seoGroup: Record<string, JsonValue> = {
        metaTitle: seoMeta.metaTitle ?? entity.title.slice(0, 70),
        metaDescription: seoMeta.metaDescription ?? '',
        ...(seoMeta.canonicalUrl ? { canonicalUrl: seoMeta.canonicalUrl } : {}),
        ...(seoMeta.ogImage ? { ogImage: seoMeta.ogImage } : {}),
        noIndex: Boolean(seoMeta.noIndex),
        jsonLdType: seoMeta.jsonLdType ?? 'Article',
      }
      baseDoc.seo = seoGroup

      let seoAuditProposal: MigratedDocument['seoAuditProposal']
      if (entity.status === 'publish' && !seoMeta.metaDescription) {
        const draftedDesc = buildAutoMetaDescription(
          entity.title,
          deSouped.markdown,
        )
        seoAuditProposal = {
          docId: entity.slug,
          collection: colSchema.collectionName,
          suggestedSeo: {
            ...seoGroup,
            metaDescription: draftedDesc,
          },
          reason:
            'Autonomous SEO agent drafted missing meta description and verified Schema.org JSON-LD type.',
        }
        seoAuditProposals.push(seoAuditProposal)
      }

      documents.push({
        collection: colSchema.collectionName,
        id: entity.slug,
        wpId: entity.wpId,
        legacyPermalink: entity.legacyPermalink,
        newRoutePath: computeNewRoutePath(entity),
        status: entity.status,
        doc: baseDoc,
        ...(seoAuditProposal ? { seoAuditProposal } : {}),
      })
    }
  }

  recordStep({
    stage: 'de-soup',
    message: `Transformed ${documents.length} documents into clean GFM Markdown and CMS blocks.`,
    count: documents.length,
  })

  recordStep({
    stage: 'seo-router',
    message: `Compiled ${redirects.length} 301 redirect(s) and ${seoAuditProposals.length} autonomous SEO review proposal(s).`,
    count: redirects.length,
  })

  if (redirects.length > 0) {
    triggeredPluginSlugs.add('redirection')
  }
  if (seoAuditProposals.length > 0) {
    triggeredPluginSlugs.add('wordpress-seo')
  }

  // Stage 4: Integration Skills & Output Artifacts
  const detectedSkills = detectSkillsForWpPlugins(
    Array.from(triggeredPluginSlugs),
  )
  const skillProposals: Array<ApplySkillToBaseResult> = []

  if (options.installSkills !== false) {
    for (const skill of detectedSkills) {
      const targetPage = shortcodeTargetPages.get(skill.id)
      const proposal = await applySkillToBase(skill.id, {
        existingCollections: inferredSchemas.baseBlueprints,
        ...(targetPage
          ? {
              targetPageId: targetPage.pageId,
              formSlug: targetPage.formSlug,
            }
          : {}),
      })
      skillProposals.push(proposal)

      if (options.target === 'code' && options.outDir) {
        await applySkillToCode(skill.id, options.outDir)
      }
    }
  }

  recordStep({
    stage: 'skills',
    message: `Prepared ${skillProposals.length} Integration Skill proposal(s): ${detectedSkills.map((s) => s.slug).join(', ') || 'none'}.`,
    count: skillProposals.length,
  })

  const humanReviewReportMarkdown = [
    `# WordPress Evacuation Receipt — ${site.title || 'Migrated Site'}`,
    '',
    `- **Source**: \`${site.link || options.url || 'WXR Archive'}\``,
    `- **Entities Extracted**: ${entities.length}`,
    `- **Collections Inferred**: ${inferredSchemas.collections.map((c) => `\`${c.collectionName}\``).join(', ')}`,
    `- **Documents Migrated**: ${documents.length}`,
    `- **Media Assets Re-Hosted**: ${rehostedMedia.length}`,
    `- **301 Redirects Compiled**: ${redirects.length}`,
    `- **Integration Skills Queued**: ${detectedSkills.map((s) => `\`${s.id}\``).join(', ') || 'None'}`,
    `- **Autonomous SEO Review Items Staged**: ${seoAuditProposals.length}`,
    '',
  ].join('\n')

  if (options.outDir) {
    if (options.target === 'code' || !options.target) {
      const cfgPath = path.join(options.outDir, 'cms.config.ts')
      writeFileSync(cfgPath, inferredSchemas.cmsConfigCode, 'utf8')
    }
    writeFileSync(
      path.join(options.outDir, 'redirects.json'),
      JSON.stringify(redirects, null, 2) + '\n',
      'utf8',
    )
    writeFileSync(
      path.join(options.outDir, 'MIGRATION_REVIEW_REPORT.md'),
      humanReviewReportMarkdown,
      'utf8',
    )
  }

  recordStep({
    stage: 'seed-store',
    message: `Evacuation complete. ${documents.length} document(s) and ${seoAuditProposals.length} review proposal(s) ready.`,
    count: documents.length,
  })

  return {
    site,
    entitiesCount: entities.length,
    inferredSchemas,
    documents,
    redirects,
    rehostedMedia,
    detectedSkills,
    skillProposals,
    seoAuditProposals,
    steps,
    humanReviewReportMarkdown,
  }
}
