import { defineCollection } from '../../../../packages/core/src/definition'

export const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
})
