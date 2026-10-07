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

export function BlockView({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  switch (block._type) {
    case 'hero':
      return <HeroBlock block={block} onSelectField={onSelectField} />
    case 'richText':
      return <RichTextBlock block={block} onSelectField={onSelectField} />
    case 'image':
      return <ImageBlock block={block} onSelectField={onSelectField} />
    case 'cta':
      return <CtaBlock block={block} onSelectField={onSelectField} />
    default:
      return null
  }
}

function HeroBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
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
          onClick={
            onSelectField
              ? (e) => {
                  e.stopPropagation()
                  onSelectField('heading')
                }
              : undefined
          }
          className="text-4xl font-bold tracking-tight sm:text-5xl"
          style={{ fontFamily: 'var(--cms-font-heading)' }}
        >
          {str(block.heading) ||
            (onSelectField ? 'Click to add hero heading…' : '')}
        </h1>
        {(str(block.subheading) || onSelectField) && (
          <p
            onClick={
              onSelectField
                ? (e) => {
                    e.stopPropagation()
                    onSelectField('subheading')
                  }
                : undefined
            }
            className="mx-auto mt-4 max-w-2xl text-lg opacity-80"
          >
            {str(block.subheading) ||
              (onSelectField ? 'Click to add subheading…' : '')}
          </p>
        )}
      </div>
    </section>
  )
}

function RichTextBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  const md = str(block.markdown)
  return (
    <div
      onClick={
        onSelectField
          ? (e) => {
              e.stopPropagation()
              onSelectField('markdown')
            }
          : undefined
      }
      className="prose-cms"
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {md || (onSelectField ? '*Click to edit Markdown content…*' : '')}
      </ReactMarkdown>
    </div>
  )
}

function ImageBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  const image = str(block.image)
  if (!image) {
    if (!onSelectField) return null
    return (
      <div
        onClick={(e) => {
          e.stopPropagation()
          onSelectField('image')
        }}
        className="rounded-lg border border-dashed border-[var(--cms-border)] py-10 text-center text-sm text-[var(--cms-muted)]"
      >
        Click to upload or generate an image with AI…
      </div>
    )
  }
  return (
    <figure>
      <MediaImg
        src={image}
        className="w-full object-cover"
        style={{ borderRadius: 'var(--cms-radius)' }}
      />
      {(str(block.caption) || onSelectField) && (
        <figcaption
          onClick={
            onSelectField
              ? (e) => {
                  e.stopPropagation()
                  onSelectField('caption')
                }
              : undefined
          }
          className="mt-2 text-center text-sm text-[var(--cms-muted)]"
        >
          {str(block.caption) || (onSelectField ? 'Click to add caption…' : '')}
        </figcaption>
      )}
    </figure>
  )
}

function CtaBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  const href = str(block.href) || '#'
  return (
    <section
      className="px-8 py-10 text-center"
      style={{
        background: 'var(--cms-accent-soft)',
        borderRadius: 'var(--cms-radius)',
      }}
    >
      {(str(block.heading) || onSelectField) && (
        <h2
          onClick={
            onSelectField
              ? (e) => {
                  e.stopPropagation()
                  onSelectField('heading')
                }
              : undefined
          }
          className="mb-4 text-2xl font-semibold"
          style={{
            color: 'var(--cms-heading)',
            fontFamily: 'var(--cms-font-heading)',
          }}
        >
          {str(block.heading) ||
            (onSelectField ? 'Click to add CTA heading…' : '')}
        </h2>
      )}
      <a
        href={href}
        onClick={
          onSelectField
            ? (e) => {
                e.preventDefault()
                e.stopPropagation()
                onSelectField('label')
              }
            : undefined
        }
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
