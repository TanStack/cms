import { z } from 'zod'
import { reportFields } from './report-access'
import { defaultNavigation } from './model'
import {
  calculateTrends,
  productSchema,
  inventorySchema,
  saleSchema,
  reportSchema,
} from './trends'
import { getCmsConfig, canAccessCollection } from '@tanstack/cms-core'
import type { CmsOpContext } from '@tanstack/cms-core'
import {
  CmsError,
  assertCollectionAccess,
  assertQueryableFields,
  commitDocument,
  redactDoc,
  protectWrite,
  stageWrite,
  recordAdminAudit,
  listInterfaces,
  accessContext,
  systemContext,
  listAs,
  withMode,
  getAs,
} from '@tanstack/cms-core/server'
import { evacuateWordPress } from '@tanstack/cms-migrate-wp'
import { listSkills } from '@tanstack/cms-skills'
import { cmsSearchFields, createCmsSearch } from '@tanstack/search-cms'
import { publishCollectionBlueprints } from './schema-registry.server'
import type { z as Zod } from 'zod'
import type {
  onboardingInput,
  preferencesInput,
  wpEvacuateInput,
} from './operations'
import type { CollectionDefinition } from './schema-registry'

/** Reads whose result the op checks itself (`assertCollectionAccess`, `protectWrite`). */
const CHECKED = systemContext('base op: checked by the op')

function guardSources(ctx: CmsOpContext) {
  for (const [name, fields] of Object.entries(reportFields)) {
    assertCollectionAccess(ctx.session, name, 'read')
    for (const field of fields)
      assertQueryableFields([name], undefined, field, ctx.session)
  }
}
async function committed(name: string, id: string, ctx: CmsOpContext) {
  const doc =
    (
      await getAs(CHECKED, {
        collection: name,
        id,
        staged: false,
        populate: false,
      })
    )?.doc ?? null
  if (!doc) throw new CmsError('Document not found.', 'NOT_FOUND')
  assertCollectionAccess(ctx.session, name, 'read', doc)
  return redactDoc(name, doc, ctx.session)
}
export async function dashboard(ctx: CmsOpContext) {
  const shop = await committed('shop', 'settings', ctx)
  const reports = await listAs(accessContext({ session: ctx.session }), {
    collection: 'reports',
    limit: 50,
    populate: false,
  })
  return {
    shop,
    interfaces: await listInterfaces(ctx),
    collections: Object.values(getCmsConfig().collections)
      .filter(
        (c) =>
          !['shop', 'reports', 'page', 'interfaces'].includes(c.name) &&
          canAccessCollection(ctx.session, c, 'read'),
      )
      .map((c) => ({ label: c.label, href: `/c/${c.name}` })),
    reports: reports.items.map((r) => ({
      id: r.id,
      title: String(redactDoc('reports', r.doc, ctx.session).title ?? r.id),
    })),
  }
}
export async function onboardingTurn(
  data: Zod.infer<typeof onboardingInput>,
  ctx: CmsOpContext,
) {
  assertCollectionAccess(ctx.session, 'shop', 'read')
  const replies = {
    intro:
      'What are you keeping track of? In v0, we can set up a coffee shop with products, suppliers, inventory, and sales.',
    template:
      'Here is the coffee-shop template. Inventory tracks quantities, roast dates, and reorder thresholds. Sales connect drinks and pastries through receipts. What should we call your shop?',
    pairings:
      'Would you like to see which pastries sell with which drinks? We can include receipt-based pairings in your trends report.',
    preview:
      'Your setup is ready to inspect. Accept it to save your shop preferences. Admins can create collections and add fields in Collections using a reviewed schema draft.',
  }
  const unsupported =
    /(?:add|create|new)\s+(?:a\s+)?(?:field|collection|schema)|track.*(?:payroll|employee)/i.test(
      data.message,
    )
  return {
    reply: unsupported
      ? 'Chat setup uses the coffee-shop template. Admins can add collections and fields in Collections; natural-language schema proposals are coming later.'
      : replies[data.step],
    schema: Object.values(getCmsConfig().collections)
      .filter((c) =>
        ['products', 'suppliers', 'inventory', 'sales'].includes(c.name),
      )
      .map((c) => ({
        name: c.name,
        fields: c.fields.map((f) => ({ name: f.name, type: f.type })),
      })),
    filter: {
      collection: 'inventory',
      comparison: 'quantity <= reorderThreshold',
    },
    report: {
      query: {
        skill: 'coffee-trends',
        version: 1,
        recentDays: 7,
        baselineDays: 28,
      },
      visualization: 'summary',
      title: 'Weekly coffee trends',
    },
  }
}
export async function completeOnboarding(
  data: Zod.infer<typeof preferencesInput>,
  ctx: CmsOpContext,
) {
  const before = await committed('shop', 'settings', ctx)
  assertCollectionAccess(ctx.session, 'shop', 'update', before)
  const doc = protectWrite(
    'shop',
    {
      ...before,
      ...data,
      onboardingComplete: true,
      navigation: defaultNavigation,
      published: true,
    },
    before,
    ctx.session,
  )
  await commitDocument('shop', 'settings', doc, {
    session: ctx.session,
    actor: ctx.session.user!.id,
    expectedRevision: Number(before._revision ?? 0),
    summary: 'Accepted coffee-shop onboarding',
  })
  return { ok: true }
}
async function reportData(endDate: string, ctx: CmsOpContext) {
  guardSources(ctx)
  const sources: Array<{ collection: string; id: string }> = []
  async function rows<T>(name: string, schema: z.ZodType<T>) {
    const result: Array<T & { id: string }> = []
    let cursor: string | undefined
    do {
      const page = await listAs(
        accessContext({ session: ctx.session, mode: 'edit' }),
        { collection: name, limit: 500, cursor, populate: false },
      )
      for (const row of page.items) {
        const parsed = schema.safeParse(redactDoc(name, row.doc, ctx.session))
        if (!parsed.success)
          throw new CmsError(
            `A ${name} record is incomplete or invalid. Correct it in Content before running trends.`,
            'VALIDATION_FAILED',
          )
        sources.push({ collection: name, id: row.id })
        result.push({ ...parsed.data, id: row.id })
      }
      cursor = page.nextCursor
    } while (cursor)
    return result
  }
  const products = await rows('products', productSchema)
  const sales = await rows('sales', saleSchema)
  const inventory = await rows('inventory', inventorySchema)
  const shop = await committed('shop', 'settings', ctx)
  const result = calculateTrends(
    {
      products,
      sales,
      inventory,
      pairingsEnabled: shop.pairingsEnabled === true,
    },
    endDate,
  )
  return {
    title: `Coffee trends — ${endDate}`,
    query: { skill: 'coffee-trends', version: 1, endDate, sources },
    visualization: 'summary',
    generatedAt: new Date().toISOString(),
    result,
  }
}
export async function previewTrends(
  data: { endDate: string },
  ctx: CmsOpContext,
) {
  const report = await reportData(data.endDate, ctx)
  await recordAdminAudit({
    action: 'base.report.preview',
    actor: ctx.session.user!.id,
    target: data.endDate,
  })
  return report
}
export async function submitReport(
  data: { endDate: string },
  ctx: CmsOpContext,
) {
  const id = `coffee-trends-${data.endDate}`
  const before =
    (
      await getAs(CHECKED, {
        collection: 'reports',
        id,
        staged: false,
        populate: false,
      })
    )?.doc ?? null
  assertCollectionAccess(
    ctx.session,
    'reports',
    before ? 'update' : 'create',
    before,
  )
  const report = await reportData(data.endDate, ctx)
  const doc = protectWrite(
    'reports',
    { ...report, published: true },
    before,
    ctx.session,
  )
  const pending = await stageWrite({
    collection: 'reports',
    docId: id,
    type: before ? 'update' : 'create',
    doc,
    actor: ctx.session.user!.id,
    source: 'review',
    instruction: 'Publish the on-demand coffee trends snapshot',
    expectedRevision: Number(before?._revision ?? 0),
  })
  return { pendingId: pending.id, reportId: id, staged: true }
}
export async function readReport(id: string, ctx: CmsOpContext) {
  guardSources(ctx)
  const report = await committed('reports', id, ctx)
  if (report.published !== true)
    throw new CmsError('This report is not published.', 'NOT_FOUND')
  const query = z
    .object({
      skill: z.literal('coffee-trends'),
      version: z.literal(1),
      endDate: z.string(),
      sources: z.array(
        z.object({
          collection: z.enum(['products', 'sales', 'inventory']),
          id: z.string(),
        }),
      ),
    })
    .parse(report.query)
  // Snapshots may have been generated by a user with broader document access.
  for (const ref of query.sources) await committed(ref.collection, ref.id, ctx)
  return {
    ...report,
    title: String(report.title),
    query,
    result: reportSchema.parse(report.result),
  }
}
export async function readPage(id: string, ctx: CmsOpContext) {
  return committed('page', id, ctx)
}

export async function evacuateWordPressToBase(
  data: Zod.infer<typeof wpEvacuateInput>,
  ctx: CmsOpContext,
) {
  if (
    !ctx.session.isAuthenticated ||
    !ctx.session.isAdmin ||
    ctx.session.scope?.collections
  ) {
    throw new CmsError(
      'Only an administrator can evacuate a WordPress site into Base.',
      'FORBIDDEN',
    )
  }

  const evacResult = await evacuateWordPress({
    url: data.url,
    wxr: data.wxr,
    target: 'base',
    installSkills: true,
  })

  // 1. Collect all dynamic collection blueprints (inferred CPTs + skill collections)
  const blueprintMap = new Map<string, CollectionDefinition>()
  for (const bp of evacResult.inferredSchemas.baseBlueprints) {
    blueprintMap.set(bp.name, bp)
  }
  for (const proposal of evacResult.skillProposals) {
    for (const sp of proposal.schemaProposals) {
      if (sp.action === 'create-collection') {
        blueprintMap.set(sp.definition.name, sp.definition)
      }
    }
  }

  const collectionsCreated = await publishCollectionBlueprints(
    Array.from(blueprintMap.values()),
    ctx,
  )

  const actor = ctx.session.user?.id ?? 'wp-evacuator'

  // 2. Commit migrated documents into dynamic collections
  let documentsImported = 0
  for (const docItem of evacResult.documents) {
    if (!getCmsConfig().collections[docItem.collection]) continue
    const existing =
      (
        await getAs(CHECKED, {
          collection: docItem.collection,
          id: docItem.id,
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    await commitDocument(docItem.collection, docItem.id, docItem.doc, {
      session: ctx.session,
      actor,
      expectedRevision: Number(existing?._revision ?? 0),
      summary: `Evacuated WordPress ${docItem.collection} #${docItem.wpId}`,
    })
    documentsImported++
  }

  // 3. Commit 301 redirect rules into the redirects collection
  let redirectsCreated = 0
  if (evacResult.redirects.length > 0 && getCmsConfig().collections.redirects) {
    for (let i = 0; i < evacResult.redirects.length; i++) {
      const rule = evacResult.redirects[i]
      if (!rule) continue
      const redirId = `wp-redirect-${rule.wpId}-${i + 1}`
      const existing =
        (
          await getAs(CHECKED, {
            collection: 'redirects',
            id: redirId,
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      await commitDocument(
        'redirects',
        redirId,
        {
          title: `${rule.from} -> ${rule.to}`,
          sourcePath: rule.from,
          destinationUrl: rule.to,
          statusCode: String(rule.statusCode),
          hitCount: 0,
          published: true,
        },
        {
          session: ctx.session,
          actor,
          expectedRevision: Number(existing?._revision ?? 0),
          summary: `Preserved 301 redirect from ${rule.from} to ${rule.to}`,
        },
      )
      redirectsCreated++
    }
  }

  // 4. Stage autonomous SEO improvements into the Human Review Queue
  let stagedReviewCount = 0
  for (const seoProposal of evacResult.seoAuditProposals) {
    if (!getCmsConfig().collections[seoProposal.collection]) continue
    const current =
      (
        await getAs(CHECKED, {
          collection: seoProposal.collection,
          id: seoProposal.docId,
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    if (!current) continue
    await stageWrite({
      collection: seoProposal.collection,
      docId: seoProposal.docId,
      type: 'update',
      doc: {
        ...current,
        seo: seoProposal.suggestedSeo,
      },
      actor: 'seo-autonomous-agent',
      source: 'agent',
      instruction: seoProposal.reason,
      expectedRevision: Number(current._revision ?? 0),
    })
    stagedReviewCount++
  }

  // 5. Stage Integration Skill persistent interfaces into the Human Review Queue
  for (const skillProp of evacResult.skillProposals) {
    for (const iface of skillProp.interfaceProposals) {
      if (!getCmsConfig().collections.interfaces) continue
      const existingIface =
        (
          await getAs(CHECKED, {
            collection: 'interfaces',
            id: iface.id,
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      await stageWrite({
        collection: 'interfaces',
        docId: iface.id,
        type: existingIface ? 'update' : 'create',
        doc: {
          title: iface.title,
          kind: iface.kind,
          mode: iface.mode,
          definition: iface.definition,
          schedule: iface.cron ? { cron: iface.cron } : null,
          published: true,
        },
        actor: skillProp.skillId,
        source: 'agent',
        instruction: `Install persistent interface "${iface.title}" (${skillProp.skillId})`,
        expectedRevision: Number(existingIface?._revision ?? 0),
      })
      stagedReviewCount++
    }
  }

  // 6. Verify and populate faceted search (@tanstack/search-cms) over migrated collections
  const facetedSearchCollections: Array<{
    collection: string
    searchableFields: Array<string>
    totalIndexed: number
  }> = []
  for (const colName of collectionsCreated) {
    const colDef = getCmsConfig().collections[colName]
    if (!colDef) continue
    const searchFields = cmsSearchFields(colDef)
    const engine = createCmsSearch({
      collection: colDef,
      access: withMode(ctx.access, 'edit'),
    })
    const queryRes = await engine.search({ limit: 50 })
    facetedSearchCollections.push({
      collection: colName,
      searchableFields: Object.keys(searchFields),
      totalIndexed: queryRes.total,
    })
  }

  // 7. Update shop settings with migrated site title if available
  if (evacResult.site.title) {
    const beforeShop =
      (
        await getAs(CHECKED, {
          collection: 'shop',
          id: 'settings',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    if (beforeShop) {
      await commitDocument(
        'shop',
        'settings',
        {
          ...beforeShop,
          name: evacResult.site.title,
          onboardingComplete: true,
          published: true,
        },
        {
          session: ctx.session,
          actor,
          expectedRevision: Number(beforeShop._revision ?? 0),
          summary: `Completed WordPress evacuation for ${evacResult.site.title}`,
        },
      )
    }
  }

  return {
    ok: true,
    siteTitle: evacResult.site.title || 'Migrated WordPress Site',
    steps: evacResult.steps,
    collectionsCreated,
    documentsImported,
    redirectsCreated,
    skillsInstalled: evacResult.detectedSkills.map((s) => s.id),
    availableSkills: listSkills().map((s) => s.id),
    stagedReviewCount,
    facetedSearchCollections,
    humanReviewReportMarkdown: evacResult.humanReviewReportMarkdown,
  }
}
