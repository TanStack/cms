import { defineCollection, seoField } from '@tanstack/cms-core'

export const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  imageField: 'cover',
  summaryField: 'excerpt',
  bylineField: 'author',
  bodyField: 'body',
  dateField: 'publishedDate',
  schemaType: 'BlogPosting',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'author', label: 'Author', type: 'text' },
    { name: 'publishedDate', label: 'Published', type: 'date' },
    { name: 'cover', label: 'Cover', type: 'image' },
    { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
    { name: 'body', label: 'Body', type: 'markdown' },
    seoField(),
  ],
})

// A declared role is kept; the summary is never also the body.
export const article = defineCollection({
  name: 'article',
  label: 'Articles',
  titleField: 'title',
  summaryField: 'description',
  bodyField: 'content',
  dateField: 'date',
  imageField: 'banner',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'thumb', label: 'Thumbnail', type: 'image' },
    { name: 'banner', label: 'Banner', type: 'image' },
    { name: 'description', label: 'Description', type: 'markdown' },
    { name: 'content', label: 'Content', type: 'richtext' },
    { name: 'date', label: 'Date', type: 'datetime' },
  ],
})

// A url field named like an image is what the SEO image fallback picks today.
export const page = defineCollection({
  name: 'page',
  label: 'Pages',
  titleField: 'title',
  imageField: 'coverImage',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'coverImage', label: 'Cover', type: 'url' },
    { name: 'blocks', label: 'Content', type: 'blocks' },
  ],
})
