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
  queryDocuments,
  readDocument,
  redactDoc,
  protectWrite,
  stageWrite,
  recordAdminAudit,
  listInterfaces,
} from '@tanstack/cms-core/server'
import type { z as Zod } from 'zod'
import type { onboardingInput, preferencesInput } from './operations'

function guardSources(ctx: CmsOpContext) {
  for (const [name, fields] of Object.entries(reportFields)) {
    assertCollectionAccess(ctx.session, name, 'read')
    for (const field of fields)
      assertQueryableFields([name], undefined, field, ctx.session)
  }
}
async function committed(name: string, id: string, ctx: CmsOpContext) {
  const doc = await readDocument(name, id)
  if (!doc) throw new CmsError('Document not found.', 'NOT_FOUND')
  assertCollectionAccess(ctx.session, name, 'read', doc)
  return redactDoc(name, doc, ctx.session)
}
export async function dashboard(ctx: CmsOpContext) {
  const shop = await committed('shop', 'settings', ctx)
  const reports = await queryDocuments({
    collection: 'reports',
    session: ctx.session,
    publishedOnly: true,
    limit: 50,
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
      const page = await queryDocuments({
        collection: name,
        session: ctx.session,
        limit: 500,
        cursor,
      })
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
  const before = await readDocument('reports', id)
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
