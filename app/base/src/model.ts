import {
  defineCollection,
  defineInterfaceCollection,
} from '@tanstack/cms-core/definition'
import type { Collection, Field } from '@tanstack/cms-core/definition'

const readRoles = ['admin', 'editor', 'viewer']
/**
 * A Base collection's pure half. Its audit hooks and server-side read checks
 * are attached at runtime (`collection-runtime.ts`), so the definition loads
 * without server code.
 */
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
    access: {
      read: readRoles,
      write: ['admin', 'editor'],
      delete: ['admin', 'editor'],
      publish: ['admin', 'editor'],
    },
    ...extra,
  })
}
export const collections = [
  defineInterfaceCollection(),
  baseCollection('products', 'Products', 'name', [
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
  baseCollection('suppliers', 'Suppliers', 'name', [
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'email', label: 'Email', type: 'email' },
  ]),
  baseCollection('inventory', 'Inventory', 'name', [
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
  baseCollection('sales', 'Sales', 'receipt', [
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
  baseCollection(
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
  baseCollection(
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
      // `read` is `reportReadAccess`, attached at runtime.
      access: {
        write: ['admin', 'editor'],
        publish: ['admin', 'editor'],
        delete: ['admin', 'editor'],
      },
    },
  ),
  baseCollection(
    'page',
    'Pages',
    'title',
    [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'body', label: 'Content', type: 'markdown', media: true },
    ],
    { bodyField: 'body', path: (_doc, id) => `/p/${id}` },
  ),
]
export const domainCollections = [
  'products',
  'suppliers',
  'inventory',
  'sales',
] as const
export const defaultNavigation = domainCollections.map((name) => ({
  label: collections.find((c) => c.name === name)!.label,
  href: `/c/${name}`,
}))
