/** Side panel for editing the fields of the currently selected page block. */
import { blockTypeMap } from '@tanstack/cms-core'
import { MediaImg } from '../../lib/media-img'
import { useCmsAuth } from '../../lib/auth'
import { MarkdownEditor } from '../markdown-editor'
import type { Block } from '@tanstack/cms-core'
import { InlineImageControl, InlineObjectAiBar, str } from './shared'

export function SelectedBlockEditor({
  block,
  originalBlock,
  index,
  total,
  focusField,
  changed,
  busy,
  pageTitle,
  showInlineAi,
  onToggleInlineAi,
  onRunAi,
  onChangeDraft,
  onSave,
  onCancel,
  onMove,
  onDelete,
  onToggleAddBelow,
}: {
  block: Block
  originalBlock: Block
  index: number
  total: number
  focusField?: string
  changed: boolean
  busy: null | 'ai' | 'save'
  pageTitle: string
  showInlineAi: boolean
  onToggleInlineAi: () => void
  onRunAi: (prompt: string) => void
  onChangeDraft: (next: Block) => void
  onSave: (override?: Block) => void
  onCancel: () => void
  onMove: (dir: -1 | 1) => void
  onDelete: () => void
  onToggleAddBelow: () => void
}) {
  const { ai } = useCmsAuth()
  const hasTextAi = Boolean(ai?.text)
  const bt = blockTypeMap()[block._type]
  const label = bt?.label ?? block._type
  const isDirty =
    changed || JSON.stringify(block) !== JSON.stringify(originalBlock)

  const setField = (name: string, value: string | number | boolean) => {
    onChangeDraft({ ...block, [name]: value })
  }

  return (
    <div className="space-y-3" onClick={(e) => e.stopPropagation()}>
      {/* Contextual Object Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">
            ✦ Selected: {label} (#{index + 1})
          </span>
          {changed && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              AI Proposed
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasTextAi && (
            <>
              <button
                type="button"
                onClick={onToggleInlineAi}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  showInlineAi
                    ? 'bg-indigo-600 text-white'
                    : 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100'
                }`}
              >
                ✨ Ask AI
              </button>
              <span className="mx-0.5 h-4 w-px bg-neutral-200" />
            </>
          )}

          <button
            type="button"
            title="Move block up"
            disabled={index === 0 || busy !== null}
            onClick={() => onMove(-1)}
            className="rounded px-2 py-1 text-xs text-neutral-600 ring-1 ring-neutral-200 hover:bg-neutral-100 disabled:opacity-30"
          >
            ↑
          </button>
          <button
            type="button"
            title="Move block down"
            disabled={index === total - 1 || busy !== null}
            onClick={() => onMove(1)}
            className="rounded px-2 py-1 text-xs text-neutral-600 ring-1 ring-neutral-200 hover:bg-neutral-100 disabled:opacity-30"
          >
            ↓
          </button>
          <button
            type="button"
            title="Add block below"
            disabled={busy !== null}
            onClick={onToggleAddBelow}
            className="rounded px-2 py-1 text-xs text-neutral-600 ring-1 ring-neutral-200 hover:bg-neutral-100"
          >
            + Below
          </button>
          <button
            type="button"
            title="Delete block"
            disabled={busy !== null}
            onClick={onDelete}
            className="rounded px-2 py-1 text-xs text-red-600 ring-1 ring-red-200 hover:bg-red-50"
          >
            Delete
          </button>

          <span className="mx-0.5 h-4 w-px bg-neutral-200" />

          <button
            type="button"
            disabled={busy !== null || !isDirty}
            onClick={() => onSave()}
            className="rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-40"
          >
            {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-50"
          >
            Done
          </button>
        </div>
      </div>

      {/* Inline AI Prompt Bar for this Block */}
      {hasTextAi && showInlineAi && (
        <InlineObjectAiBar
          targetLabel={`${label} (#${index + 1})`}
          placeholder={
            block._type === 'richText'
              ? 'e.g. "Rewrite in a warmer tone and add a bulleted summary"'
              : block._type === 'hero'
                ? 'e.g. "Make the heading bolder and focus on developer velocity"'
                : `e.g. "Improve the copy of this ${label.toLowerCase()}"`
          }
          busy={busy === 'ai'}
          onSubmit={onRunAi}
        />
      )}

      {/* Block-Type Specific On-Page Editor */}
      {block._type === 'richText' ? (
        <MarkdownEditor
          value={str(block.markdown)}
          onChange={(val) => setField('markdown', val)}
          label="Rich Text Markdown"
          fieldName="markdown"
          contextTitle={pageTitle}
          rows={12}
          defaultMode="split"
          onSave={async (finalMarkdown) => {
            const updated = { ...block, markdown: finalMarkdown }
            onChangeDraft(updated)
            onSave(updated)
          }}
          onCancel={onCancel}
          saving={busy === 'save'}
          changed={changed}
          autoFocus
        />
      ) : block._type === 'hero' ? (
        <div className="space-y-3">
          {/* Direct visual editing inside the Hero layout */}
          <section
            className="relative overflow-hidden"
            style={{
              background: 'var(--cms-heading)',
              color: 'var(--cms-bg)',
              borderRadius: 'var(--cms-radius)',
            }}
          >
            {str(block.image) && (
              <MediaImg
                src={str(block.image)}
                className="absolute inset-0 h-full w-full object-cover opacity-50"
              />
            )}
            <div className="relative space-y-3 px-8 py-14 text-center">
              <input
                autoFocus={!focusField || focusField === 'heading'}
                type="text"
                value={str(block.heading)}
                onChange={(e) => setField('heading', e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSave()
                }}
                placeholder="Hero heading…"
                className="w-full rounded-md border border-white/25 bg-black/25 px-3 py-2 text-center text-3xl font-bold tracking-tight text-white placeholder:text-white/50 focus:border-white focus:outline-none sm:text-5xl"
                style={{ fontFamily: 'var(--cms-font-heading)' }}
              />
              <input
                autoFocus={focusField === 'subheading'}
                type="text"
                value={str(block.subheading)}
                onChange={(e) => setField('subheading', e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSave()
                }}
                placeholder="Subheading (optional)…"
                className="mx-auto block w-full max-w-2xl rounded-md border border-white/25 bg-black/25 px-3 py-1.5 text-center text-lg text-white/90 placeholder:text-white/50 focus:border-white focus:outline-none"
              />
            </div>
          </section>
          <InlineImageControl
            label="Hero background image"
            value={str(block.image)}
            onChange={(url) => setField('image', url)}
          />
        </div>
      ) : block._type === 'cta' ? (
        <section
          className="space-y-4 px-8 py-8 text-center"
          style={{
            background: 'var(--cms-accent-soft)',
            borderRadius: 'var(--cms-radius)',
          }}
        >
          <input
            autoFocus={!focusField || focusField === 'heading'}
            type="text"
            value={str(block.heading)}
            onChange={(e) => setField('heading', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSave()
            }}
            placeholder="Call to action heading…"
            className="w-full rounded-md border border-neutral-300 bg-white/90 px-3 py-2 text-center text-2xl font-semibold focus:border-indigo-500 focus:outline-none"
            style={{
              color: 'var(--cms-heading)',
              fontFamily: 'var(--cms-font-heading)',
            }}
          />
          <div className="mx-auto flex max-w-lg flex-wrap items-center justify-center gap-3">
            <label className="flex-1 text-left text-xs font-medium text-neutral-700">
              Button label
              <input
                autoFocus={focusField === 'label'}
                type="text"
                value={str(block.label)}
                onChange={(e) => setField('label', e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSave()
                }}
                placeholder="Learn more"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
              />
            </label>
            <label className="flex-1 text-left text-xs font-medium text-neutral-700">
              Button link (href)
              <input
                type="text"
                value={str(block.href)}
                onChange={(e) => setField('href', e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSave()
                }}
                placeholder="/contact or https://…"
                className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
              />
            </label>
          </div>
        </section>
      ) : block._type === 'image' ? (
        <div className="space-y-3">
          <InlineImageControl
            label="Block Image"
            value={str(block.image)}
            onChange={(url) => setField('image', url)}
          />
          <input
            autoFocus={focusField === 'caption'}
            type="text"
            value={str(block.caption)}
            onChange={(e) => setField('caption', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSave()
            }}
            placeholder="Image caption (optional)…"
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-center text-sm text-neutral-700"
          />
        </div>
      ) : (
        /* Generic fallback for any custom block type */
        <div className="space-y-3">
          {bt?.fields.map((f) =>
            f.type === 'textarea' || (f.type as string) === 'markdown' ? (
              <div key={f.name}>
                <span className="mb-1 block text-xs font-medium text-neutral-700">
                  {f.label}
                </span>
                <MarkdownEditor
                  value={str(block[f.name])}
                  onChange={(v) => setField(f.name, v)}
                  label={f.label}
                  fieldName={f.name}
                  contextTitle={pageTitle}
                  rows={8}
                />
              </div>
            ) : f.type === 'image' ? (
              <InlineImageControl
                key={f.name}
                label={f.label}
                value={str(block[f.name])}
                onChange={(url) => setField(f.name, url)}
              />
            ) : (
              <label
                key={f.name}
                className="block text-xs font-medium text-neutral-700"
              >
                {f.label}
                <input
                  type={f.type === 'number' ? 'number' : 'text'}
                  value={
                    f.type === 'number'
                      ? Number(block[f.name] ?? 0)
                      : str(block[f.name])
                  }
                  onChange={(e) =>
                    setField(
                      f.name,
                      f.type === 'number'
                        ? Number(e.target.value)
                        : e.target.value,
                    )
                  }
                  className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
                />
              </label>
            ),
          )}
        </div>
      )}
    </div>
  )
}

/* ========================================================================== */
/* 3. INTERACTIVE POST EDITOR (used on `/post/$id`)                           */
/* ========================================================================== */
