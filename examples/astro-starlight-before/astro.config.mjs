// @ts-check
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

// A small, real Starlight docs site — the "before" side of the migration.
// The content lives as Markdown/MDX files under src/content/docs with
// frontmatter; the sidebar is derived from that tree. The migration reads those
// files directly (no server needed) — see ../astro-starlight-after.
export default defineConfig({
  integrations: [
    starlight({
      title: 'Acme Docs',
      description: 'Documentation for the Acme widget toolkit.',
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/acme/widgets',
        },
      ],
      sidebar: [
        { label: 'Start here', items: [{ autogenerate: { directory: 'start' } }] },
        { label: 'Guides', items: [{ autogenerate: { directory: 'guides' } }] },
        { label: 'Reference', items: [{ autogenerate: { directory: 'reference' } }] },
      ],
    }),
  ],
  server: { port: 3012 },
})
