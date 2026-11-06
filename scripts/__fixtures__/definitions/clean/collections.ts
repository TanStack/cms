import { defineCollection } from '../../../../packages/core/src/index'

export const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text', required: true }],
})
