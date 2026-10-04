/**
 * The public renderer: one component per block type. Driven entirely by the
 * block data — the same `blocks` array the admin edits and the agent writes.
 */
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MediaImg } from '@/lib/media-img'
import type { Block } from '@/collections'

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
    <section className="relative overflow-hidden rounded-xl bg-neutral-900 text-white">
      {image && (
        <MediaImg
          src={image}
          className="absolute inset-0 h-full w-full object-cover opacity-50"
        />
      )}
      <div className="relative px-8 py-20 text-center">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          {str(block.heading)}
        </h1>
        {str(block.subheading) && (
          <p className="mx-auto mt-4 max-w-2xl text-lg text-neutral-200">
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
      <MediaImg src={image} className="w-full rounded-xl object-cover" />
      {str(block.caption) && (
        <figcaption className="mt-2 text-center text-sm text-neutral-500">
          {str(block.caption)}
        </figcaption>
      )}
    </figure>
  )
}

function CtaBlock({ block }: { block: Block }) {
  const href = str(block.href) || '#'
  return (
    <section className="rounded-xl bg-indigo-50 px-8 py-10 text-center">
      {str(block.heading) && (
        <h2 className="mb-4 text-2xl font-semibold text-indigo-950">
          {str(block.heading)}
        </h2>
      )}
      <a
        href={href}
        className="inline-block rounded-md bg-indigo-600 px-6 py-3 font-medium text-white hover:bg-indigo-700"
      >
        {str(block.label) || 'Learn more'}
      </a>
    </section>
  )
}
