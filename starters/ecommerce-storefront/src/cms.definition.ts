import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'product',
      label: 'Products',
      titleField: 'title',
      summaryField: 'description',
      fields: [
        {
          name: 'title',
          label: 'Product Title',
          type: 'text',
          required: true,
        },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        { name: 'description', label: 'Description', type: 'textarea' },
      ],
    }),
    defineCollection({
      name: 'variant',
      label: 'Product Variants',
      titleField: 'sku',
      fields: [
        { name: 'sku', label: 'SKU', type: 'text', required: true },
        {
          name: 'product',
          label: 'Product',
          type: 'relation',
          collection: 'product',
        },
        {
          name: 'priceCents',
          label: 'Price (cents)',
          type: 'number',
          required: true,
        },
        {
          name: 'currency',
          label: 'Currency',
          type: 'select',
          options: ['USD', 'EUR'],
          defaultValue: 'USD',
        },
        {
          name: 'inventory',
          label: 'Inventory Count',
          type: 'number',
          defaultValue: 0,
        },
      ],
    }),
    defineCollection({
      name: 'cart',
      label: 'Persisted Carts',
      titleField: 'customerEmail',
      fields: [
        {
          name: 'customerEmail',
          label: 'Customer Email',
          type: 'email',
          required: true,
        },
        { name: 'itemsJson', label: 'Cart Items JSON', type: 'textarea' },
      ],
    }),
    defineCollection({
      name: 'order',
      label: 'Orders',
      titleField: 'orderNumber',
      fields: [
        {
          name: 'orderNumber',
          label: 'Order Number',
          type: 'text',
          required: true,
        },
        {
          name: 'customerEmail',
          label: 'Customer Email',
          type: 'email',
          required: true,
        },
        {
          name: 'totalCents',
          label: 'Total (cents)',
          type: 'number',
          required: true,
        },
        {
          name: 'transactionId',
          label: 'Payment Transaction ID',
          type: 'text',
          required: true,
        },
        {
          name: 'status',
          label: 'Order Status',
          type: 'select',
          options: ['paid', 'cancelled'],
          defaultValue: 'paid',
        },
      ],
    }),
  ],
})
