import { defineBlock, defineCollection } from '@tanstack/cms-core'
import { sharedFields } from './shared'

// Nothing to declare, and block types (no `titleField`) are left alone.
export const vendor = defineCollection({
  name: 'vendor',
  label: 'Vendors',
  titleField: 'name',
  fields: [{ name: 'name', label: 'Name', type: 'text' }],
})

export const hero = defineBlock({
  type: 'hero',
  label: 'Hero',
  fields: [{ name: 'image', label: 'Image', type: 'image' }],
})

export const product = defineCollection({
  name: 'product',
  label: 'Products',
  titleField: 'name',
  fields: [{ name: 'name', label: 'Name', type: 'text' }, ...sharedFields],
})

export const listing = defineCollection({
  name: 'listing',
  label: 'Listings',
  titleField: 'name',
  fields: sharedFields,
})
