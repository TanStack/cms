import { z } from 'zod'
import { DEMO_END_DATE } from './seed'

export const dateInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`)
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s
  }, 'Use a valid calendar date.')
export const trendsInput = z.object({
  endDate: dateInput.default(DEMO_END_DATE),
})
export const productSchema = z.object({
  name: z.string(),
  category: z.enum(['beans', 'drink', 'pastry']),
})
export const saleSchema = z.object({
  soldAt: z.string().datetime(),
  items: z.array(
    z.object({
      product: z.string(),
      quantity: z.number().nonnegative(),
      unitPriceCents: z.number().int().nonnegative(),
    }),
  ),
})
export const inventorySchema = z.object({
  name: z.string(),
  product: z.string(),
  quantity: z.number().nonnegative(),
  unit: z.string(),
  reorderThreshold: z.number().nonnegative(),
})
export type Product = z.infer<typeof productSchema> & { id: string }
export type Sale = z.infer<typeof saleSchema>
export type Inventory = z.infer<typeof inventorySchema>
export const reportSchema = z.object({
  period: z.object({
    start: dateInput,
    end: dateInput,
    baselineStart: dateInput,
  }),
  revenueCents: z.number(),
  receipts: z.number(),
  products: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      units: z.number(),
      revenueCents: z.number(),
      baselineDaily: z.number(),
      recentDaily: z.number(),
      changePercent: z.number().nullable(),
      status: z.enum([
        'increase',
        'normal',
        'zero-baseline',
        'insufficient-history',
      ]),
    }),
  ),
  lowStock: z.array(
    z.object({
      name: z.string(),
      quantity: z.number(),
      unit: z.string(),
      reorderThreshold: z.number(),
    }),
  ),
  pairings: z.array(
    z.object({ drink: z.string(), pastry: z.string(), receipts: z.number() }),
  ),
  notes: z.array(z.string()),
})
export type TrendsResult = z.infer<typeof reportSchema>
const DAY = 86400000
export function calculateTrends(
  data: {
    products: Array<Product>
    sales: Array<Sale>
    inventory: Array<Inventory>
    pairingsEnabled: boolean
  },
  endDate = DEMO_END_DATE,
): TrendsResult {
  trendsInput.parse({ endDate })
  const end = Date.parse(`${endDate}T00:00:00Z`) + DAY
  const start = end - 7 * DAY
  const baselineStart = start - 28 * DAY
  const productMap = new Map(data.products.map((p) => [p.id, p]))
  const rows = new Map(
    data.products.map((p) => [
      p.id,
      { id: p.id, name: p.name, units: 0, baselineUnits: 0, revenueCents: 0 },
    ]),
  )
  const pairs = new Map<
    string,
    { drink: string; pastry: string; receipts: number }
  >()
  let revenueCents = 0,
    receipts = 0
  let firstSale = Infinity
  for (const sale of data.sales) {
    const at = Date.parse(sale.soldAt)
    if (at >= end) continue
    firstSale = Math.min(firstSale, at)
    if (at < baselineStart) continue
    const recent = at >= start
    if (recent) receipts++
    for (const item of sale.items) {
      const row = rows.get(item.product)
      if (!row) continue
      if (recent) {
        row.units += item.quantity
        row.revenueCents += item.quantity * item.unitPriceCents
        revenueCents += item.quantity * item.unitPriceCents
      } else row.baselineUnits += item.quantity
    }
    if (recent && data.pairingsEnabled) {
      const present = [
        ...new Set(
          sale.items.filter((i) => i.quantity > 0).map((i) => i.product),
        ),
      ]
      for (const drink of present.filter(
        (id) => productMap.get(id)?.category === 'drink',
      )) {
        for (const pastry of present.filter(
          (id) => productMap.get(id)?.category === 'pastry',
        )) {
          const key = `${drink}:${pastry}`
          const row = pairs.get(key) ?? {
            drink: productMap.get(drink)!.name,
            pastry: productMap.get(pastry)!.name,
            receipts: 0,
          }
          row.receipts++
          pairs.set(key, row)
        }
      }
    }
  }
  const enoughHistory = firstSale < baselineStart + DAY
  return {
    period: {
      start: new Date(start).toISOString().slice(0, 10),
      end: endDate,
      baselineStart: new Date(baselineStart).toISOString().slice(0, 10),
    },
    revenueCents,
    receipts,
    products: [...rows.values()].map((row) => {
      const baselineDaily = row.baselineUnits / 28,
        recentDaily = row.units / 7
      const changePercent =
        enoughHistory && baselineDaily > 0
          ? Math.round((recentDaily / baselineDaily - 1) * 1000) / 10
          : null
      return {
        id: row.id,
        name: row.name,
        units: row.units,
        revenueCents: row.revenueCents,
        baselineDaily,
        recentDaily,
        changePercent,
        status: !enoughHistory
          ? 'insufficient-history'
          : baselineDaily === 0
            ? 'zero-baseline'
            : changePercent! >= 30
              ? 'increase'
              : 'normal',
      }
    }),
    lowStock: data.inventory
      .filter(
        (i) => productMap.has(i.product) && i.quantity <= i.reorderThreshold,
      )
      .map(({ name, quantity, unit, reorderThreshold }) => ({
        name,
        quantity,
        unit,
        reorderThreshold,
      })),
    pairings: [...pairs.values()].sort((a, b) => b.receipts - a.receipts),
    notes: [
      !enoughHistory
        ? 'Insufficient history: a full 28-day baseline is unavailable.'
        : 'Baseline: preceding 28 days; recent: seven days. Increases of 30% or more are flagged.',
      'Pairings count receipts containing both products, not individual items. Demo receipts are daily aggregates.',
    ],
  }
}
