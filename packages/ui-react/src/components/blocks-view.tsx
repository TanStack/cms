/**
 * The public renderer: one component per block type. Driven entirely by the
 * block data — the same `blocks` array the admin edits and the agent writes.
 * Styled from the theme's CSS variables so every app skins it by token swap.
 */
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { blockTypeMap } from '@tanstack/cms-core'
import { MediaImg } from '../lib/media-img'
import type { ComponentType, MouseEvent } from 'react'
import type { Block, BlockType, Field } from '@tanstack/cms-core'

const str = (v: unknown) => (typeof v === 'string' ? v : '')

export interface BlockViewProps {
  block: Block
  onSelectField?: (fieldName: string) => void
}

export interface BlocksViewProps {
  /** Array of typed blocks to render in sequence. */
  blocks: ReadonlyArray<Block>
  /** Optional wrapper class name (defaults to `'space-y-8'`). */
  className?: string
  /** Optional callback when a field inside a block at `index` is clicked. */
  onSelectBlockField?: (blockIndex: number, fieldName: string) => void
}

/**
 * Render an ordered array of CMS blocks using the built-in or custom block
 * components registered in `defineCms({ blockTypes })`.
 */
export function BlocksView({
  blocks,
  className = 'space-y-8',
  onSelectBlockField,
}: BlocksViewProps) {
  if (!Array.isArray(blocks) || blocks.length === 0) return null
  return (
    <div className={className}>
      {blocks.map((block, index) => (
        <BlockView
          key={index}
          block={block}
          onSelectField={
            onSelectBlockField
              ? (fieldName) => onSelectBlockField(index, fieldName)
              : undefined
          }
        />
      ))}
    </div>
  )
}

export function BlockView({ block, onSelectField }: BlockViewProps) {
  const bt = blockTypeMap()[block._type] as
    | (BlockType & {
        component?: ComponentType<{
          block: Block
          onSelectField?: (fieldName: string) => void
        }>
      })
    | undefined
  if (bt && typeof bt.component === 'function') {
    const CustomComponent = bt.component
    return <CustomComponent block={block} onSelectField={onSelectField} />
  }

  switch (block._type) {
    case 'hero':
      return <HeroBlock block={block} onSelectField={onSelectField} />
    case 'richText':
      return <RichTextBlock block={block} onSelectField={onSelectField} />
    case 'image':
      return <ImageBlock block={block} onSelectField={onSelectField} />
    case 'cta':
      return <CtaBlock block={block} onSelectField={onSelectField} />
    case 'callout':
      return <CalloutBlock block={block} onSelectField={onSelectField} />
    case 'code':
      return <CodeBlock block={block} onSelectField={onSelectField} />
    case 'columns':
      return <ColumnsBlock block={block} onSelectField={onSelectField} />
    case 'embed':
      return <EmbedBlock block={block} onSelectField={onSelectField} />
    default:
      return (
        <GenericBlockView
          block={block}
          blockType={bt}
          onSelectField={onSelectField}
        />
      )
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

function CalloutBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  const tone = str(block.tone) || 'note'
  const title = str(block.title)
  const md = str(block.markdown) || str(block.body)
  return (
    <aside
      className="border-l-4 px-5 py-4"
      style={{
        borderColor: 'var(--cms-accent)',
        background: 'var(--cms-accent-soft)',
        borderRadius: 'var(--cms-radius)',
      }}
    >
      {(title || onSelectField) && (
        <div
          onClick={
            onSelectField
              ? (e) => {
                  e.stopPropagation()
                  onSelectField('title')
                }
              : undefined
          }
          className="mb-1 text-xs font-semibold uppercase tracking-wide"
          style={{ color: 'var(--cms-heading)' }}
        >
          {title || tone}
        </div>
      )}
      <div
        onClick={
          onSelectField
            ? (e) => {
                e.stopPropagation()
                onSelectField('markdown')
              }
            : undefined
        }
        className="prose-cms text-sm"
      >
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{md}</ReactMarkdown>
      </div>
    </aside>
  )
}

function CodeBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  const code = str(block.code)
  const language = str(block.language)
  const filename = str(block.filename)
  return (
    <div
      className="overflow-hidden border border-[var(--cms-border)]"
      style={{ borderRadius: 'var(--cms-radius)' }}
    >
      {(filename || language) && (
        <div className="flex items-center justify-between border-b border-[var(--cms-border)] bg-neutral-900 px-4 py-1.5 text-xs text-neutral-300">
          <span>{filename || language}</span>
          {filename && language && (
            <span className="uppercase opacity-60">{language}</span>
          )}
        </div>
      )}
      <pre
        onClick={
          onSelectField
            ? (e) => {
                e.stopPropagation()
                onSelectField('code')
              }
            : undefined
        }
        className="overflow-x-auto bg-neutral-950 p-4 text-xs leading-relaxed text-neutral-100"
      >
        <code>{code}</code>
      </pre>
    </div>
  )
}

function ColumnsBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  const left = str(block.left)
  const right = str(block.right)
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <div
        onClick={
          onSelectField
            ? (e) => {
                e.stopPropagation()
                onSelectField('left')
              }
            : undefined
        }
        className="prose-cms rounded-lg border border-[var(--cms-border)] p-5"
      >
        <ReactMarkdown remarkPlugins={[remarkGfm]}>
          {left || (onSelectField ? '*Click to edit left column…*' : '')}
        </ReactMarkdown>
      </div>
      <div
        onClick={
          onSelectField
            ? (e) => {
                e.stopPropagation()
                onSelectField('right')
              }
            : undefined
        }
        className="prose-cms rounded-lg border border-[var(--cms-border)] p-5"
      >
        <ReactMarkdown remarkPlugins={[remarkGfm]}>
          {right || (onSelectField ? '*Click to edit right column…*' : '')}
        </ReactMarkdown>
      </div>
    </div>
  )
}

function EmbedBlock({
  block,
  onSelectField,
}: {
  block: Block
  onSelectField?: (fieldName: string) => void
}) {
  const url = str(block.url)
  const title = str(block.title) || 'Embedded content'
  const caption = str(block.caption)
  return (
    <figure className="space-y-2">
      <div
        onClick={
          onSelectField
            ? (e) => {
                e.stopPropagation()
                onSelectField('url')
              }
            : undefined
        }
        className="overflow-hidden border border-[var(--cms-border)] bg-neutral-50 p-4 text-sm"
        style={{ borderRadius: 'var(--cms-radius)' }}
      >
        <div className="font-medium" style={{ color: 'var(--cms-heading)' }}>
          {title}
        </div>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="text-xs underline opacity-80"
          >
            {url}
          </a>
        )}
      </div>
      {caption && (
        <figcaption className="text-center text-xs text-[var(--cms-muted)]">
          {caption}
        </figcaption>
      )}
    </figure>
  )
}

function GenericBlockView({
  block,
  blockType,
  onSelectField,
}: {
  block: Block
  blockType?: BlockType
  onSelectField?: (fieldName: string) => void
}) {
  const userKeys = Object.keys(block).filter((k) => k !== '_type')
  if (!blockType && userKeys.length === 0) {
    return null
  }

  const fields: Array<Field> =
    blockType?.fields ??
    userKeys.map((name) => ({
      name,
      label: name,
      type: 'text',
    }))

  return (
    <section
      className="space-y-3 border border-[var(--cms-border)] bg-[var(--cms-surface)] p-6"
      style={{ borderRadius: 'var(--cms-radius)' }}
    >
      {fields.map((field) => {
        const raw = block[field.name]
        const fieldType = field.type as string
        const handleClick = onSelectField
          ? (e: MouseEvent) => {
              e.stopPropagation()
              onSelectField(field.name)
            }
          : undefined

        if (fieldType === 'image') {
          const src = str(raw)
          if (!src) {
            if (!onSelectField) return null
            return (
              <div
                key={field.name}
                onClick={handleClick}
                className="rounded-lg border border-dashed border-[var(--cms-border)] py-6 text-center text-sm text-[var(--cms-muted)]"
              >
                Click to set {field.label}…
              </div>
            )
          }
          return (
            <MediaImg
              key={field.name}
              src={src}
              className="w-full object-cover"
              style={{ borderRadius: 'var(--cms-radius)' }}
            />
          )
        }

        if (fieldType === 'markdown' || fieldType === 'textarea') {
          const md = str(raw)
          if (!md && !onSelectField) return null
          return (
            <div key={field.name} onClick={handleClick} className="prose-cms">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {md || `*Click to edit ${field.label}…*`}
              </ReactMarkdown>
            </div>
          )
        }

        if (fieldType === 'boolean') {
          return (
            <div
              key={field.name}
              onClick={handleClick}
              className="text-xs text-[var(--cms-muted)]"
            >
              <span className="font-medium">{field.label}:</span>{' '}
              {raw ? 'Yes' : 'No'}
            </div>
          )
        }

        const display = Array.isArray(raw)
          ? raw.join(', ')
          : typeof raw === 'number'
            ? String(raw)
            : str(raw)

        if (!display && !onSelectField) return null

        const isHeading =
          field.name === 'heading' ||
          field.name === 'title' ||
          field.name === 'quote'

        return (
          <div
            key={field.name}
            onClick={handleClick}
            className={
              isHeading ? 'text-xl font-semibold' : 'text-sm leading-relaxed'
            }
            style={isHeading ? { color: 'var(--cms-heading)' } : undefined}
          >
            {display || (onSelectField ? `Click to edit ${field.label}…` : '')}
          </div>
        )
      })}
    </section>
  )
}
