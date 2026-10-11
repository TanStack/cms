import {
  canAccessCollection,
  getCmsConfig,
  hasPermission,
} from '@tanstack/cms-core'
import type { AccessRuleContext, Field } from '@tanstack/cms-core'

export const reportFields = {
  products: ['name', 'category'],
  sales: [
    'soldAt',
    'items',
    'items.product',
    'items.quantity',
    'items.unitPriceCents',
  ],
  inventory: ['name', 'product', 'quantity', 'unit', 'reorderThreshold'],
  shop: ['pairingsEnabled'],
} as const

/** Protect snapshots on every CMS surface, including the generic document API. */
export function reportReadAccess({ session }: AccessRuleContext): boolean {
  if (!hasPermission(session, 'content.read')) return false
  const config = getCmsConfig()
  for (const [name, paths] of Object.entries(reportFields)) {
    const collection = config.collections[name]
    if (!canAccessCollection(session, collection, 'read')) return false
    // Generic document endpoints cannot reconstruct historical per-row ACLs.
    if (typeof collection.access?.read === 'function') return false
    for (const path of paths) {
      let fields: Array<Field> = collection.fields
      for (const segment of path.split('.')) {
        const field = fields.find((f) => f.name === segment)
        if (!field) continue
        const rule = field.access?.read
        if (
          typeof rule === 'function' ||
          (rule && !rule.includes(session.role ?? ''))
        )
          return false
        fields = field.fields ?? []
      }
    }
  }
  return true
}
