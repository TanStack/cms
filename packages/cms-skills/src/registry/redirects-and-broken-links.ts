import type { CmsSkillManifest } from '../engine/types'

export const redirectsAndBrokenLinksSkill: CmsSkillManifest = {
  id: '@tanstack/skill-redirects-and-broken-links',
  slug: 'redirects-and-broken-links',
  version: '0.1.0',
  replacesWpPlugins: [
    'redirection',
    'pretty-links',
    'broken-link-checker',
    'safe-redirect-manager',
    'eps-301-redirects',
  ],
  description:
    'Replaces Redirection, Pretty Links, and Broken Link Checker with a managed redirects collection and an automatic afterUpdate hook that creates 301 redirects whenever a published slug changes.',
  collections: [
    {
      name: 'redirects',
      label: 'Redirects',
      titleField: 'title',
      description: 'Managed 301/302/307 URL redirects and hit tracking.',
      fields: [
        {
          name: 'title',
          label: 'Redirect Label',
          type: 'text',
          required: true,
        },
        {
          name: 'sourcePath',
          label: 'Source Path',
          type: 'text',
          required: true,
          defaultValue: '/',
        },
        {
          name: 'destinationUrl',
          label: 'Destination URL',
          type: 'text',
          required: true,
          defaultValue: '/',
        },
        {
          name: 'statusCode',
          label: 'Status Code',
          type: 'select',
          options: ['301', '302', '307'],
          defaultValue: '301',
        },
        {
          name: 'hitCount',
          label: 'Hit Count',
          type: 'number',
          min: 0,
          defaultValue: 0,
        },
        {
          name: 'published',
          label: 'Published',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    },
  ],
  events: [
    {
      id: 'skill.redirects.autoSlugRedirect',
      on: 'document.updated',
      description:
        'Automatically creates a 301 redirect record when a published document changes its slug so links never rot.',
      handlerTemplate: `import { defineEventHandler } from '@tanstack/cms-core'

export const onSlugChangedCreateRedirect = defineEventHandler({
  id: 'skill.redirects.autoSlugRedirect',
  on: 'document.updated',
  async run(ctx) {
    const prev = ctx.event.previousDocument ?? {}
    const next = ctx.event.document ?? {}
    if (
      prev.published &&
      typeof prev.slug === 'string' &&
      typeof next.slug === 'string' &&
      prev.slug !== next.slug
    ) {
      const from = prev.slug.startsWith('/') ? prev.slug : \`/\${prev.slug}\`
      const to = next.slug.startsWith('/') ? next.slug : \`/\${next.slug}\`
      await ctx.cms.create('redirects', \`auto-\${Date.now()}\`, {
        title: \`\${from} -> \${to}\`,
        sourcePath: from,
        destinationUrl: to,
        statusCode: '301',
        hitCount: 0,
        published: true,
      })
    }
  },
})
`,
    },
  ],
  agentTools: [
    'listRedirects',
    'createRedirect',
    'checkBrokenLinks',
  ],
  skillMarkdown: `# @tanstack/skill-redirects-and-broken-links

Replaces Redirection, Pretty Links, and Broken Link Checker.

## Capabilities
1. **Redirects Collection**: Stores \`sourcePath\`, \`destinationUrl\`, \`statusCode\` (\`301 | 302 | 307\`), and \`hitCount\`.
2. **Automatic Link-Rot Prevention**: Hooks into \`document.updated\` so any slug change on a published record automatically creates a 301 redirect from the old slug to the new slug.
`,
}
