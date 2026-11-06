import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

const collections = [
  defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    imageField: 'hero',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    summaryField: 'excerpt',
    bylineField: 'author',
    bodyField: 'body',
    dateField: 'publishedDate',
    schemaType: 'BlogPosting',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'author', label: 'Author', type: 'text' },
      {
        name: 'category',
        label: 'Category',
        type: 'select',
        options: ['announcement', 'tutorial', 'architecture', 'release'],
      },
      {
        name: 'tags',
        label: 'Tags',
        type: 'multiselect',
        options: ['tanstack', 'sqlite', 'mcp', 'ai', 'migrations'],
      },
      { name: 'publishedDate', label: 'Published date', type: 'date' },
      {
        name: 'relatedPosts',
        label: 'Related posts',
        type: 'relation',
        collection: 'post',
        many: true,
      },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'markdown' },
      { name: 'published', label: 'Published', type: 'boolean' },
      // Voting (§2 of the voting skill): cached tallies, recomputed from the
      // vote collection on every vote — never written by clients directly.
      { name: 'upvotes', label: 'Upvotes', type: 'number' },
      { name: 'downvotes', label: 'Downvotes', type: 'number' },
      { name: 'score', label: 'Score', type: 'number' },
    ],
  }),
  // Voting (§2): one document per (post, voter). The deterministic id
  // `vote:<postId>:<voterId>` is the uniqueness constraint — the store's
  // primary key (collection, id) makes double-votes overwrite instead of
  // double-counting.
  defineCollection({
    name: 'vote',
    label: 'Votes',
    titleField: 'id',
    fields: [
      { name: 'post', label: 'Post', type: 'relation', collection: 'post' },
      { name: 'voter', label: 'Voter', type: 'text' },
      { name: 'value', label: 'Value', type: 'number' },
    ],
  }),
]

export const definition = defineCmsDefinition({
  collections,
})
