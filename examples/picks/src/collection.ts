import { defineCollection } from '@tanstack/cms-core'
export const picks = defineCollection({
  name: 'picks',
  label: 'Guitar picks',
  titleField: 'name',
  search: { fields: ['name', 'vendor', 'notes', 'material'] },
  fields: [
    { name: 'vendor', label: 'Vendor', type: 'text', facet: true, index: true },
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'code', label: 'Code', type: 'text' },
    {
      name: 'thickness_mm',
      label: 'Thickness (mm)',
      type: 'number',
      facet: { type: 'range', buckets: [0.7, 1, 1.5, 2] },
      index: true,
    },
    {
      name: 'width_mm',
      label: 'Width (mm)',
      type: 'number',
      required: false,
      facet: { type: 'range' },
    },
    {
      name: 'material',
      label: 'Material',
      type: 'text',
      facet: { type: 'hierarchy', separator: '/' },
      index: true,
    },
    { name: 'color', label: 'Color', type: 'text' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
    {
      name: 'outline_json',
      label: 'Measured outline',
      type: 'json',
      required: false,
    },
    { name: 'crop_file', label: 'Scan image', type: 'image', required: false },
    { name: 'source_url', label: 'Manufacturer specification', type: 'url' },
    { name: 'published', label: 'Published', type: 'boolean' },
  ],
})
