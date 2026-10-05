import type { Payload } from 'payload'

// Minimal Lexical editor-state builders. The richText fields store Lexical JSON
// (SerializedEditorState), so the seed produces real Lexical nodes — giving the
// TanStack CMS migration genuine Lexical content to convert into the core's
// markdown-based `richText` block.
type Node = Record<string, unknown>

const text = (t: string): Node => ({
  type: 'text',
  version: 1,
  text: t,
  format: 0,
  style: '',
  mode: 'normal',
  detail: 0,
})

const paragraph = (...children: Array<Node>): Node => ({
  type: 'paragraph',
  version: 1,
  format: '',
  indent: 0,
  direction: 'ltr',
  children,
})

const heading = (tag: string, t: string): Node => ({
  type: 'heading',
  tag,
  version: 1,
  format: '',
  indent: 0,
  direction: 'ltr',
  children: [text(t)],
})

const lexical = (...children: Array<Node>) => ({
  root: {
    type: 'root',
    format: '',
    indent: 0,
    version: 1,
    direction: 'ltr',
    children,
  },
})

/**
 * Idempotent seed. Wired into `config.onInit`, so it runs on first boot of the
 * dev server (and any `getPayload`). Safe to run repeatedly — it no-ops once the
 * collections have content.
 */
export async function seed(payload: Payload): Promise<void> {
  const { totalDocs: users } = await payload.count({ collection: 'users' })
  if (users === 0) {
    await payload.create({
      collection: 'users',
      data: { email: 'admin@example.com', password: 'admin', name: 'Admin' },
    })
    payload.logger.info('Seeded admin user: admin@example.com / admin')
  }

  const { totalDocs: pages } = await payload.count({ collection: 'pages' })
  if (pages === 0) {
    await payload.create({
      collection: 'pages',
      data: {
        title: 'Welcome',
        slug: '/',
        published: true,
        layout: [
          {
            blockType: 'hero',
            heading: 'Welcome',
            subheading: 'Edit this page — or ask the agent to.',
          },
          {
            blockType: 'richText',
            content: lexical(
              paragraph(
                text(
                  'This is the home page. Content is built from blocks you can reorder, edit, and let an agent rewrite in place.',
                ),
              ),
            ),
          },
        ],
      },
    })
    await payload.create({
      collection: 'pages',
      data: {
        title: 'About us',
        slug: '/about',
        published: false,
        layout: [
          {
            blockType: 'richText',
            content: lexical(
              paragraph(text('A short, boring about page waiting for a rewrite.')),
            ),
          },
        ],
      },
    })
    payload.logger.info('Seeded pages: Welcome, About us')
  }

  const { totalDocs: posts } = await payload.count({ collection: 'posts' })
  if (posts === 0) {
    await payload.create({
      collection: 'posts',
      data: {
        title: 'Hello world',
        author: 'Jane',
        excerpt: 'Our first post.',
        body: lexical(paragraph(text('There is not much here yet.'))),
        published: true,
      },
    })
    await payload.create({
      collection: 'posts',
      data: {
        title: 'Introducing SQLite-Backed Self-Hosting Mode',
        author: 'Jack',
        excerpt: 'Run the whole CMS from a single file — no external database.',
        body: lexical(
          heading('h2', 'Why SQLite'),
          paragraph(
            text(
              'A single-file database is the homelab-friendly default: pull, run, and your content lives in one portable file.',
            ),
          ),
        ),
        published: false,
      },
    })
    payload.logger.info('Seeded posts: Hello world, SQLite self-hosting')
  }
}
