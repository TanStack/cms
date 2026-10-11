import { createServerOnlyFn } from '@tanstack/react-start'
import { defineCollection, defineInterfaceCollection } from '@tanstack/cms-core'
import { reportReadAccess } from './report-access'
import type { ChangeHookArgs, Collection, Doc, Field } from '@tanstack/cms-core'

const readRoles = ['admin', 'editor', 'viewer']
export function baseCollection(
  name: string,
  label: string,
  titleField: string,
  fields: Array<Field>,
  extra: Partial<Collection> = {},
) {
  return defineCollection({
    name,
    label,
    titleField,
    fields: [
      ...fields,
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
    // The CMS public-site query path intentionally serves published records.
    // Base applies its authenticated collection rules on every returned document.
    hooks: {
      afterChange: createServerOnlyFn(
        async ({ id, operation }: ChangeHookArgs) => {
          const { currentSession, recordAdminAudit } =
            await import('@tanstack/cms-core/server')
          const session = currentSession()
          if (session?.user)
            await recordAdminAudit({
              action: `base.document.${operation}`,
              target: `${name}/${id}`,
              actor: session.user.id,
            })
        },
      ),
      afterDelete: createServerOnlyFn(
        async ({ id }: { id: string; actor: string }) => {
          const { currentSession, recordAdminAudit } =
            await import('@tanstack/cms-core/server')
          const session = currentSession()
          if (session?.user)
            await recordAdminAudit({
              action: 'base.document.delete',
              target: `${name}/${id}`,
              actor: session.user.id,
            })
        },
      ),
      postRead: createServerOnlyFn(
        async ({ doc }: { doc: Doc; id: string }) => {
          const { currentSession, assertCollectionAccess } =
            await import('@tanstack/cms-core/server')
          const session = currentSession()
          if (session) assertCollectionAccess(session, name, 'read', doc)
          return doc
        },
      ),
    },
    access: {
      read: readRoles,
      write: ['admin', 'editor'],
      delete: ['admin', 'editor'],
      publish: ['admin', 'editor'],
    },
    ...extra,
  })
}
export const collections = {
  interfaces: defineInterfaceCollection(),
  products: baseCollection('products', 'Products', 'name', [
    { name: 'name', label: 'Name', type: 'text' },
    {
      name: 'category',
      label: 'Category',
      type: 'select',
      options: ['beans', 'drink', 'pastry'],
    },
    {
      name: 'supplier',
      label: 'Supplier',
      type: 'relation',
      collection: 'suppliers',
    },
    { name: 'priceCents', label: 'Price (cents)', type: 'number' },
  ]),
  suppliers: baseCollection('suppliers', 'Suppliers', 'name', [
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'email', label: 'Email', type: 'email' },
  ]),
  inventory: baseCollection('inventory', 'Inventory', 'name', [
    { name: 'name', label: 'Lot name', type: 'text' },
    {
      name: 'product',
      label: 'Product',
      type: 'relation',
      collection: 'products',
    },
    { name: 'quantity', label: 'Quantity', type: 'number' },
    {
      name: 'unit',
      label: 'Unit',
      type: 'select',
      options: ['kg', 'each', 'litres'],
    },
    { name: 'roastDate', label: 'Roast date', type: 'date', required: false },
    { name: 'reorderThreshold', label: 'Reorder at', type: 'number' },
  ]),
  sales: baseCollection('sales', 'Sales', 'receipt', [
    { name: 'receipt', label: 'Receipt', type: 'text' },
    { name: 'soldAt', label: 'Sold at', type: 'datetime' },
    {
      name: 'items',
      label: 'Line items',
      type: 'array',
      fields: [
        {
          name: 'product',
          label: 'Product',
          type: 'relation',
          collection: 'products',
        },
        { name: 'quantity', label: 'Quantity', type: 'number' },
        { name: 'unitPriceCents', label: 'Unit price (cents)', type: 'number' },
      ],
    },
  ]),
  shop: baseCollection(
    'shop',
    'Shop settings',
    'name',
    [
      { name: 'name', label: 'Shop name', type: 'text' },
      {
        name: 'pairingsEnabled',
        label: 'Drink and pastry pairings',
        type: 'boolean',
      },
      {
        name: 'onboardingComplete',
        label: 'Onboarding complete',
        type: 'boolean',
      },
      { name: 'navigation', label: 'Navigation', type: 'json' },
    ],
    {
      isSingleton: true,
      access: {
        read: readRoles,
        write: ['admin'],
        publish: ['admin'],
        delete: ['admin'],
      },
    },
  ),
  reports: baseCollection(
    'reports',
    'Reports',
    'title',
    [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'query', label: 'Query definition', type: 'json' },
      {
        name: 'visualization',
        label: 'Visualization',
        type: 'select',
        options: ['summary'],
      },
      { name: 'generatedAt', label: 'Generated at', type: 'datetime' },
      { name: 'result', label: 'Snapshot', type: 'json' },
    ],
    {
      access: {
        read: reportReadAccess,
        write: ['admin', 'editor'],
        publish: ['admin', 'editor'],
        delete: ['admin', 'editor'],
      },
    },
  ),
  page: baseCollection(
    'page',
    'Pages',
    'title',
    [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'body', label: 'Content', type: 'markdown', media: true },
    ],
    { path: (_doc, id) => `/p/${id}` },
  ),
}
export const domainCollections = [
  'products',
  'suppliers',
  'inventory',
  'sales',
] as const
export const defaultNavigation = domainCollections.map((name) => ({
  label: collections[name].label,
  href: `/c/${name}`,
}))
