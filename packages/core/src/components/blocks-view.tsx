/**
 * The public renderer: one component per block type. Driven entirely by the
 * block data — the same `blocks` array the admin edits and the agent writes.
 * Styled from the theme's CSS variables so every app skins it by token swap.
 */
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MediaImg } from '../lib/media-img'
import type { Block } from '../schema'

const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function BlockView({ block }: { block: Block }) {
  switch (block._type) {
    case 'hero':
      return <HeroBlock block={block} />
    case 'richText':
      return <RichTextBlock block={block} />
    case 'image':
      return <ImageBlock block={block} />
    case 'cta':
      return <CtaBlock block={block} />
    default:
      return null
  }
}

function HeroBlock({ block }: { block: Block }) {
  const image = str(block.image)
  return (
    <section
      className="relative overflow-hidden"
      style={{
        background: 'var(--cms-heading)',
        color: 'var(--cms-bg)',
        borderRadius: 'var(--cms-radius)',
      }}
    >
      {image && (
        <MediaImg
          src={image}
          className="absolute inset-0 h-full w-full object-cover opacity-50"
        />
      )}
      <div className="relative px-8 py-20 text-center">
        <h1
          className="text-4xl font-bold tracking-tight sm:text-5xl"
          style={{ fontFamily: 'var(--cms-font-heading)' }}
        >
          {str(block.heading)}
        </h1>
        {str(block.subheading) && (
          <p className="mx-auto mt-4 max-w-2xl text-lg opacity-80">
            {str(block.subheading)}
          </p>
        )}
      </div>
    </section>
  )
}

function RichTextBlock({ block }: { block: Block }) {
  return (
    <div className="prose-cms">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {str(block.markdown)}
      </ReactMarkdown>
    </div>
  )
}

function ImageBlock({ block }: { block: Block }) {
  const image = str(block.image)
  if (!image) return null
  return (
    <figure>
      <MediaImg
        src={image}
        className="w-full object-cover"
        style={{ borderRadius: 'var(--cms-radius)' }}
      />
      {str(block.caption) && (
        <figcaption className="mt-2 text-center text-sm text-[var(--cms-muted)]">
          {str(block.caption)}
        </figcaption>
      )}
    </figure>
  )
}

function CtaBlock({ block }: { block: Block }) {
  const href = str(block.href) || '#'
  return (
    <section
      className="px-8 py-10 text-center"
      style={{
        background: 'var(--cms-accent-soft)',
        borderRadius: 'var(--cms-radius)',
      }}
    >
      {str(block.heading) && (
        <h2
          className="mb-4 text-2xl font-semibold"
          style={{ color: 'var(--cms-heading)', fontFamily: 'var(--cms-font-heading)' }}
        >
          {str(block.heading)}
        </h2>
      )}
      <a
        href={href}
        className="inline-block px-6 py-3 font-medium"
        style={{
          background: 'var(--cms-accent)',
          color: 'var(--cms-accent-fg)',
          borderRadius: 'var(--cms-radius)',
        }}
      >
        {str(block.label) || 'Learn more'}
      </a>
    </section>
  )
}
