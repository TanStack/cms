import type { SeedStore } from '@tanstack/cms-core'

// Content written on first run against an empty store, so a freshly-published
// app isn't empty (spec §8). Published so it is live immediately. Public (no
// auth) read access is still a go-day item — see GO-DAY.md.
export const seed: SeedStore = {
  documents: {
    contentItem: {
      welcome: {
        title: 'Welcome',
        slug: 'welcome',
        channel: 'web',
        priority: 1,
        body: 'This headless CMS serves one schema over REST, a typed client, and MCP.',
        published: true,
      },
    },
  },
}
