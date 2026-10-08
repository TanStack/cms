/**
 * Interactive on-page editing & object-scoped AI assistant for Pages and Posts.
 *
 * Capabilities (when `isAdmin` is true):
 * 1. Click any object on the page (Page/Post Title, Author, Excerpt, Featured
 *    Image, Post Body, or any Block on a page) to select it.
 * 2. Edit directly in place:
 *    - Simple text fields (title, heading, subheading, author, caption, CTA)
 *      can be edited directly inline with matching typography.
 *    - Markdown fields (`richText` blocks and `post.body`) open the full
 *      `MarkdownEditor` experience (toolbar, Write/Split/Preview, shortcuts, AI).
 *    - Image fields (`hero`, `image` block, post `hero`) support direct upload
 *      and Gemini AI image generation/editing on the page.
 *    - Blocks can be reordered (↑/↓), added (+), or removed (🗑) directly on-page.
 * 3. Ask AI to edit the selected object (via the inline object AI bar OR the
 *    bottom AI bar, which automatically scopes to the selected object) or clear
 *    selection to ask AI to edit the entire page/post.
 */
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Link, useRouter } from '@tanstack/react-router'
import { blockTypeMap, blockTypes, emptyBlock } from '@tanstack/cms-core'
import {
  editBlockWithAi,
  editFieldWithAi,
  editPageBlocks,
  proposeEdit,
  saveDoc,
  savePageBlocks,
} from '@tanstack/cms-api/start'
import { aiImage, uploadImage } from '@tanstack/cms-api'
import { MediaImg } from '../lib/media-img'
import { useCmsAuth } from '../lib/auth'
import { BlockView } from './blocks-view'
import { MarkdownEditor } from './markdown-editor'
import type { Block, Doc } from '@tanstack/cms-core'

const str = (v: unknown) => (typeof v === 'string' ? v : '')

export type SelectedPageObject =
  | { kind: 'title' }
  | { kind: 'block'; index: number; focusField?: string }
  | null

export type SelectedPostObject = {
  kind: 'field'
  field: 'title' | 'author' | 'excerpt' | 'hero' | 'body'
} | null

/**
 * Tracks whether the user is holding the `Ctrl` or `Option` (`Alt`) key.
 * Editing marks and click-to-edit only activate while `Ctrl` or `Option` is
 * held, so normal clicks and site navigation work uninterrupted for admins.
 */
function useEditModifierHeld(enabled: boolean): boolean {
  const [held, setHeld] = useState(false)

  useEffect(() => {
    if (!enabled) {
      setHeld(false)
      return
    }
    const sync = (e: KeyboardEvent | MouseEvent) => {
      setHeld(Boolean(e.ctrlKey || e.altKey))
    }
    const reset = () => setHeld(false)

    window.addEventListener('keydown', sync)
    window.addEventListener('keyup', sync)
    window.addEventListener('mousemove', sync, { passive: true })
    window.addEventListener('blur', reset)
    document.addEventListener('visibilitychange', reset)
    return () => {
      window.removeEventListener('keydown', sync)
      window.removeEventListener('keyup', sync)
      window.removeEventListener('mousemove', sync)
      window.removeEventListener('blur', reset)
      document.removeEventListener('visibilitychange', reset)
    }
  }, [enabled])

  return held
}

/* ========================================================================== */
/* 1. INTERACTIVE PAGE EDITOR (used on `/p/$id` and Docs `/` home)            */
/* ========================================================================== */

export function InteractivePageContent({
  id,
  doc,
  collection = 'page',
}: {
  id: string
  doc: Doc
  collection?: string
}) {
  const { isAdmin, ai } = useCmsAuth()
  const hasTextAi = Boolean(ai?.text)
  const router = useRouter()

  const currentBlocks = Array.isArray(doc.blocks)
    ? (doc.blocks as Array<Block>)
    : []
  const currentTitle = str(doc.title)

  // Selection state
  const [selected, setSelected] = useState<SelectedPageObject>(null)
  const modifierHeld = useEditModifierHeld(isAdmin)

  // Draft values when directly editing the selected object
  const [titleDraft, setTitleDraft] = useState(currentTitle)
  const [blockDraft, setBlockDraft] = useState<Block | null>(null)
  const [showInlineAi, setShowInlineAi] = useState(false)
  const [addingAfterIndex, setAddingAfterIndex] = useState<number | null>(null)

  // AI proposal state (can be whole-page blocks, a single block, or the title)
  const [proposedBlocks, setProposedBlocks] = useState<Array<Block> | null>(
    null,
  )
  const [proposedTitle, setProposedTitle] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState<null | 'ai' | 'save'>(null)
  const [error, setError] = useState<string | null>(null)

  // Sync drafts when underlying loader data or selection changes
  useEffect(() => {
    setTitleDraft(proposedTitle ?? currentTitle)
  }, [currentTitle, proposedTitle])

  useEffect(() => {
    if (selected?.kind === 'block') {
      const sourceBlocks = proposedBlocks ?? currentBlocks
      const b = sourceBlocks[selected.index]
      setBlockDraft(b ? { ...b } : null)
    } else {
      setBlockDraft(null)
    }
    setShowInlineAi(false)
  }, [selected?.kind, selected?.kind === 'block' ? selected.index : -1, doc])

  const canEdit = isAdmin
  const showEditMarks = canEdit && modifierHeld
  const activeBlocks = (canEdit ? proposedBlocks : null) ?? currentBlocks
  const activeTitle = (canEdit ? proposedTitle : null) ?? currentTitle
  const hasProposal =
    canEdit && (proposedBlocks !== null || proposedTitle !== null)

  const isBlockChanged = (i: number) =>
    proposedBlocks != null &&
    JSON.stringify(proposedBlocks[i]) !== JSON.stringify(currentBlocks[i])

  const isTitleChanged = proposedTitle != null && proposedTitle !== currentTitle

  // Direct save helpers
  async function saveTitleDirect(nextTitle: string) {
    setBusy('save')
    setError(null)
    try {
      await saveDoc({
        data: {
          collection,
          id,
          doc: { ...doc, title: nextTitle, blocks: activeBlocks },
        },
      })
      setProposedTitle(null)
      setSelected(null)
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save title.')
    } finally {
      setBusy(null)
    }
  }

  async function saveBlockDirect(index: number, updatedBlock: Block) {
    setBusy('save')
    setError(null)
    try {
      const nextBlocks = activeBlocks.map((b, i) =>
        i === index ? updatedBlock : b,
      )
      await savePageBlocks({
        data: { id, collection, blocks: nextBlocks } as {
          id: string
          collection?: string
          blocks: Array<Block>
        },
      })
      setProposedBlocks(null)
      setBlockDraft(updatedBlock)
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save block.')
    } finally {
      setBusy(null)
    }
  }

  async function persistBlocksList(
    nextBlocks: Array<Block>,
    nextSelected: SelectedPageObject = null,
  ) {
    setBusy('save')
    setError(null)
    try {
      await savePageBlocks({
        data: { id, collection, blocks: nextBlocks } as {
          id: string
          collection?: string
          blocks: Array<Block>
        },
      })
      setProposedBlocks(null)
      setSelected(nextSelected)
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update blocks.')
    } finally {
      setBusy(null)
    }
  }

  function moveBlock(index: number, dir: -1 | 1) {
    const target = index + dir
    if (target < 0 || target >= activeBlocks.length) return
    const next = [...activeBlocks]
    ;[next[index], next[target]] = [next[target], next[index]]
    void persistBlocksList(next, { kind: 'block', index: target })
  }

  function deleteBlock(index: number) {
    const next = activeBlocks.filter((_, i) => i !== index)
    void persistBlocksList(next, null)
  }

  function insertBlockAt(index: number, type: string) {
    const nb = emptyBlock(type)
    const next = [
      ...activeBlocks.slice(0, index),
      nb,
      ...activeBlocks.slice(index),
    ]
    setAddingAfterIndex(null)
    void persistBlocksList(next, { kind: 'block', index })
  }

  // AI edit handler — routes to the selected object (title or block) or whole page!
  async function runAi(customInstruction?: string) {
    const prompt = (customInstruction ?? instruction).trim()
    if (!prompt) return
    setBusy('ai')
    setError(null)
    try {
      if (selected?.kind === 'title') {
        const { value } = await editFieldWithAi({
          data: {
            fieldName: 'title',
            fieldLabel: 'Page Title',
            fieldType: 'text',
            currentValue: titleDraft || activeTitle,
            instruction: prompt,
            contextTitle: activeTitle,
          },
        })
        setProposedTitle(value)
        setTitleDraft(value)
      } else if (selected?.kind === 'block') {
        const targetBlock = blockDraft ?? activeBlocks[selected.index]
        if (!targetBlock) return
        const { block: updated } = await editBlockWithAi({
          data: {
            block: targetBlock,
            instruction: prompt,
            pageTitle: activeTitle,
          },
        })
        const nextBlocks = activeBlocks.map((b, idx) =>
          idx === selected.index ? updated : b,
        )
        setProposedBlocks(nextBlocks)
        setBlockDraft(updated)
      } else {
        const { blocks: next } = await editPageBlocks({
          data: { id, collection, instruction: prompt } as {
            id: string
            collection?: string
            instruction: string
          },
        })
        setProposedBlocks(next)
      }
      setInstruction('')
      setShowInlineAi(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The AI agent failed.')
    } finally {
      setBusy(null)
    }
  }

  async function onApproveProposal() {
    setBusy('save')
    setError(null)
    try {
      await saveDoc({
        data: {
          collection,
          id,
          doc: {
            ...doc,
            title: proposedTitle ?? currentTitle,
            blocks: proposedBlocks ?? currentBlocks,
          },
        },
      })
      setProposedBlocks(null)
      setProposedTitle(null)
      setInstruction('')
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save changes.')
    } finally {
      setBusy(null)
    }
  }

  function onRejectProposal() {
    setProposedBlocks(null)
    setProposedTitle(null)
    setTitleDraft(currentTitle)
    if (selected?.kind === 'block') {
      setBlockDraft(currentBlocks[selected.index] ?? null)
    }
  }

  // Describe the currently selected target for the AI bar
  const selectedLabel =
    selected?.kind === 'title'
      ? 'Page Title'
      : selected?.kind === 'block'
        ? (() => {
            const b = activeBlocks[selected.index]
            const bt = b ? blockTypeMap()[b._type] : null
            return `${bt?.label ?? b?._type ?? 'Block'} (#${selected.index + 1})`
          })()
        : null

  return (
    <>
      {/* Top Meta & Admin Mode Controls */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--cms-muted)]">
        <div className="flex items-center gap-2">
          <span>
            <code>{String(doc.slug ?? `/${id}`)}</code>
            {doc.published ? '' : ' · draft'}
          </span>
          {isAdmin && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                showEditMarks
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-neutral-100 text-neutral-600'
              }`}
            >
              {showEditMarks
                ? '✦ Editing marks active — click any highlighted element'
                : 'Hold ⌥ Option or Ctrl + click any element to edit'}
            </span>
          )}
        </div>
        {isAdmin && (
          <div className="flex items-center gap-3">
            <Link
              to="/edit/$collection/$id"
              params={{ collection, id }}
              className="hover:underline"
            >
              Open in admin →
            </Link>
          </div>
        )}
      </div>

      {/* Page Title Object */}
      {(activeTitle || showEditMarks || selected?.kind === 'title') && (
        <div className="mb-6">
          {canEdit ? (
            <div
              onClick={(e) => {
                if (
                  selected?.kind !== 'title' &&
                  (e.ctrlKey || e.altKey || showEditMarks)
                ) {
                  e.preventDefault()
                  e.stopPropagation()
                  setSelected({ kind: 'title' })
                }
              }}
              onContextMenu={(e) => {
                if (selected?.kind !== 'title' && e.ctrlKey) {
                  e.preventDefault()
                  e.stopPropagation()
                  setSelected({ kind: 'title' })
                }
              }}
              className={`group relative rounded-xl transition-all ${
                selected?.kind === 'title'
                  ? 'bg-[var(--cms-surface)] p-3 ring-2 ring-[var(--cms-accent)] shadow-sm'
                  : isTitleChanged
                    ? 'rounded-xl p-2 ring-2 ring-[var(--cms-accent)] ring-offset-4'
                    : showEditMarks
                      ? 'cursor-pointer rounded-lg p-1.5 -mx-1.5 ring-2 ring-dashed ring-[var(--cms-accent)]/60 hover:ring-solid hover:ring-[var(--cms-accent)]'
                      : ''
              }`}
            >
              {/* Editing mark badge when holding Ctrl/Option or AI proposed */}
              {selected?.kind !== 'title' &&
                (showEditMarks || isTitleChanged) && (
                  <span className="pointer-events-none absolute -top-2.5 right-2 z-10 rounded-full bg-[var(--cms-accent)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--cms-accent-fg)] shadow-2xs">
                    {isTitleChanged
                      ? '✨ AI Proposed Title'
                      : '✎ Title · Click to edit'}
                  </span>
                )}

              {selected?.kind === 'title' ? (
                <div
                  className="space-y-2.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                        ✦ Selected: Page Title
                      </span>
                      {isTitleChanged && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          AI Proposed
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {hasTextAi && (
                        <button
                          type="button"
                          onClick={() => setShowInlineAi((v) => !v)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            showInlineAi
                              ? 'bg-indigo-600 text-white'
                              : 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100'
                          }`}
                        >
                          ✨ Ask AI
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy !== null || titleDraft === currentTitle}
                        onClick={() => void saveTitleDirect(titleDraft)}
                        className="rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-40"
                      >
                        {busy === 'save' ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTitleDraft(currentTitle)
                          setProposedTitle(null)
                          setSelected(null)
                        }}
                        className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-50"
                      >
                        Done
                      </button>
                    </div>
                  </div>

                  {hasTextAi && showInlineAi && (
                    <InlineObjectAiBar
                      targetLabel="Page Title"
                      placeholder='e.g. "Make it punchier and under 6 words"'
                      busy={busy === 'ai'}
                      onSubmit={(prompt) => void runAi(prompt)}
                    />
                  )}

                  <input
                    autoFocus
                    type="text"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void saveTitleDirect(titleDraft)
                      }
                      if (e.key === 'Escape') {
                        setTitleDraft(currentTitle)
                        setSelected(null)
                      }
                    }}
                    placeholder="Enter page title…"
                    className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-3xl font-bold tracking-tight focus:border-indigo-500 focus:outline-none sm:text-4xl"
                    style={{
                      color: 'var(--cms-heading)',
                      fontFamily: 'var(--cms-font-heading)',
                    }}
                  />
                </div>
              ) : (
                <h1
                  className="text-4xl font-bold tracking-tight"
                  style={{
                    color: 'var(--cms-heading)',
                    fontFamily: 'var(--cms-font-heading)',
                  }}
                >
                  {activeTitle || (
                    <span className="italic opacity-40">
                      Untitled page (click to add title)
                    </span>
                  )}
                </h1>
              )}
            </div>
          ) : (
            activeTitle && (
              <h1
                className="text-4xl font-bold tracking-tight"
                style={{
                  color: 'var(--cms-heading)',
                  fontFamily: 'var(--cms-font-heading)',
                }}
              >
                {activeTitle}
              </h1>
            )
          )}
        </div>
      )}

      {/* Blocks List */}
      <article className="space-y-6">
        {activeBlocks.map((block, i) => {
          const isSelected =
            canEdit && selected?.kind === 'block' && selected.index === i
          const changed = isBlockChanged(i)
          const bt = blockTypeMap()[block._type]
          const blockLabel = bt?.label ?? block._type

          if (!canEdit) {
            return (
              <div key={i}>
                <BlockView block={block} />
              </div>
            )
          }

          return (
            <div key={i} className="space-y-2">
              <div
                onClick={(e) => {
                  if (!isSelected && (e.ctrlKey || e.altKey || showEditMarks)) {
                    e.preventDefault()
                    e.stopPropagation()
                    setSelected({ kind: 'block', index: i })
                  }
                }}
                onContextMenu={(e) => {
                  if (!isSelected && e.ctrlKey) {
                    e.preventDefault()
                    e.stopPropagation()
                    setSelected({ kind: 'block', index: i })
                  }
                }}
                className={`group relative rounded-xl transition-all ${
                  isSelected
                    ? 'bg-[var(--cms-surface)] p-4 ring-2 ring-[var(--cms-accent)] shadow-md'
                    : changed
                      ? 'rounded-xl ring-2 ring-[var(--cms-accent)] ring-offset-4'
                      : showEditMarks
                        ? 'cursor-pointer rounded-xl ring-2 ring-dashed ring-[var(--cms-accent)]/60 ring-offset-4 hover:ring-solid hover:ring-[var(--cms-accent)]'
                        : ''
                }`}
              >
                {/* Editing mark pill when holding Ctrl/Option or AI proposed */}
                {!isSelected && (showEditMarks || changed) && (
                  <div className="pointer-events-none absolute -top-3 right-3 z-10 flex items-center gap-1.5 rounded-full bg-[var(--cms-accent)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--cms-accent-fg)] shadow-sm">
                    <span>
                      {changed
                        ? `✨ AI Proposed ${blockLabel}`
                        : `✎ ${blockLabel} · Click to edit`}
                    </span>
                  </div>
                )}

                {isSelected && blockDraft ? (
                  <SelectedBlockEditor
                    block={blockDraft}
                    originalBlock={currentBlocks[i] ?? block}
                    index={i}
                    total={activeBlocks.length}
                    focusField={selected.focusField}
                    changed={changed}
                    busy={busy}
                    pageTitle={activeTitle}
                    showInlineAi={showInlineAi}
                    onToggleInlineAi={() => setShowInlineAi((v) => !v)}
                    onRunAi={(prompt) => void runAi(prompt)}
                    onChangeDraft={setBlockDraft}
                    onSave={(override) =>
                      void saveBlockDirect(i, override ?? blockDraft)
                    }
                    onCancel={() => {
                      setBlockDraft(currentBlocks[i] ?? block)
                      if (proposedBlocks) {
                        const reverted = proposedBlocks.map((b, idx) =>
                          idx === i ? (currentBlocks[i] ?? b) : b,
                        )
                        setProposedBlocks(reverted)
                      }
                      setSelected(null)
                    }}
                    onMove={(dir) => moveBlock(i, dir)}
                    onDelete={() => deleteBlock(i)}
                    onToggleAddBelow={() =>
                      setAddingAfterIndex((cur) => (cur === i ? null : i))
                    }
                  />
                ) : (
                  <BlockView
                    block={block}
                    onSelectField={
                      showEditMarks
                        ? (fieldName) => {
                            setSelected({
                              kind: 'block',
                              index: i,
                              focusField: fieldName,
                            })
                          }
                        : undefined
                    }
                  />
                )}
              </div>

              {/* Add block below drawer */}
              {addingAfterIndex === i && (
                <AddBlockPicker
                  onPick={(type) => insertBlockAt(i + 1, type)}
                  onClose={() => setAddingAfterIndex(null)}
                />
              )}
            </div>
          )
        })}

        {activeBlocks.length === 0 && (
          <div className="rounded-xl border border-dashed border-[var(--cms-border)] py-14 text-center">
            <p className="text-[var(--cms-muted)]">
              This page has no blocks yet.
            </p>
            {canEdit && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {blockTypes().map((bt) => (
                  <button
                    key={bt.type}
                    type="button"
                    onClick={() => insertBlockAt(0, bt.type)}
                    className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
                  >
                    + Add {bt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {canEdit &&
          activeBlocks.length > 0 &&
          (showEditMarks || addingAfterIndex === activeBlocks.length) && (
            <div className="pt-2 flex justify-center">
              {addingAfterIndex === activeBlocks.length ? (
                <AddBlockPicker
                  onPick={(type) => insertBlockAt(activeBlocks.length, type)}
                  onClose={() => setAddingAfterIndex(null)}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingAfterIndex(activeBlocks.length)}
                  className="rounded-full border border-dashed border-[var(--cms-accent)] bg-[var(--cms-surface)] px-4 py-1.5 text-xs font-medium text-[var(--cms-accent)] hover:bg-[var(--cms-accent-soft)]"
                >
                  + Add block to page
                </button>
              )}
            </div>
          )}
      </article>

      {/* Bottom On-Page AI Bar (scopes to Selected Object or Whole Page) */}
      {isAdmin && hasTextAi && (
        <BottomOnPageAiBar
          selectedLabel={selectedLabel}
          onClearSelection={() => setSelected(null)}
          hasProposal={hasProposal}
          busy={busy}
          error={error}
          instruction={instruction}
          onChangeInstruction={setInstruction}
          onSubmitAi={() => void runAi()}
          onApprove={() => void onApproveProposal()}
          onReject={onRejectProposal}
          defaultPlaceholder="Hold ⌥ Option or Ctrl + click to select an element, or ask AI to edit the whole page…"
        />
      )}
    </>
  )
}

/* ========================================================================== */
/* 2. SELECTED BLOCK INLINE EDITOR (WYSIWYG + MarkdownEditor + Image AI)      */
/* ========================================================================== */

function SelectedBlockEditor({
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

export function InteractivePostContent({ id, doc }: { id: string; doc: Doc }) {
  const { isAdmin, ai } = useCmsAuth()
  const hasTextAi = Boolean(ai?.text)
  const hasImageAi = Boolean(ai?.image)
  const router = useRouter()

  const [selected, setSelected] = useState<SelectedPostObject>(null)
  const modifierHeld = useEditModifierHeld(isAdmin)
  const [showInlineAi, setShowInlineAi] = useState(false)

  // Proposed document from AI or direct drafts
  const [proposedDoc, setProposedDoc] = useState<Doc | null>(null)
  const [draftDoc, setDraftDoc] = useState<Doc>(doc)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState<null | 'ai' | 'save'>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDraftDoc(proposedDoc ?? doc)
  }, [doc, proposedDoc])

  useEffect(() => {
    setShowInlineAi(false)
  }, [selected?.field])

  const canEdit = isAdmin
  const showEditMarks = canEdit && modifierHeld
  const activeDoc = (canEdit ? proposedDoc : null) ?? doc
  const hasProposal = canEdit && proposedDoc !== null

  const isFieldChanged = (field: string) =>
    proposedDoc != null &&
    JSON.stringify(proposedDoc[field]) !== JSON.stringify(doc[field])

  const setDraftField = (field: string, value: string) => {
    setDraftDoc((d) => ({ ...d, [field]: value }))
  }

  async function saveFieldDirect(field: string, value: string) {
    setBusy('save')
    setError(null)
    try {
      const nextDoc = { ...activeDoc, [field]: value }
      await saveDoc({ data: { collection: 'post', id, doc: nextDoc } })
      setProposedDoc(null)
      setSelected(null)
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.')
    } finally {
      setBusy(null)
    }
  }

  async function runAi(customInstruction?: string) {
    const prompt = (customInstruction ?? instruction).trim()
    if (!prompt) return
    setBusy('ai')
    setError(null)
    try {
      if (selected?.kind === 'field' && selected.field !== 'hero') {
        const labelMap: Record<string, string> = {
          title: 'Post Title',
          author: 'Author',
          excerpt: 'Post Excerpt',
          body: 'Post Body (Markdown)',
        }
        const fName = selected.field
        const { value } = await editFieldWithAi({
          data: {
            fieldName: fName,
            fieldLabel: labelMap[fName] ?? fName,
            fieldType:
              fName === 'body' || fName === 'excerpt' ? 'textarea' : 'text',
            currentValue: str(draftDoc[fName] ?? activeDoc[fName]),
            instruction: prompt,
            contextTitle: str(activeDoc.title),
          },
        })
        const next = { ...activeDoc, [fName]: value }
        setProposedDoc(next)
        setDraftDoc(next)
      } else if (selected?.kind === 'field' && selected.field === 'hero') {
        const { url } = await aiImage({
          data: {
            instruction: prompt,
            src: str(activeDoc.hero) || undefined,
          },
        })
        const next = { ...activeDoc, hero: url }
        setProposedDoc(next)
        setDraftDoc(next)
      } else {
        const next = await proposeEdit({
          data: {
            collection: 'post',
            id,
            instruction: prompt,
            current: activeDoc,
          },
        })
        setProposedDoc(next)
        setDraftDoc(next)
      }
      setInstruction('')
      setShowInlineAi(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The AI agent failed.')
    } finally {
      setBusy(null)
    }
  }

  async function onApproveProposal() {
    if (!proposedDoc) return
    setBusy('save')
    setError(null)
    try {
      await saveDoc({ data: { collection: 'post', id, doc: proposedDoc } })
      setProposedDoc(null)
      setInstruction('')
      await router.invalidate()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.')
    } finally {
      setBusy(null)
    }
  }

  function onRejectProposal() {
    setProposedDoc(null)
    setDraftDoc(doc)
  }

  const selectedLabelMap: Record<string, string> = {
    title: 'Post Title',
    author: 'Author',
    excerpt: 'Post Excerpt',
    hero: 'Featured Image',
    body: 'Post Body (Markdown)',
  }
  const selectedLabel = selected
    ? (selectedLabelMap[selected.field] ?? selected.field)
    : null

  const hero = str(activeDoc.hero)

  return (
    <>
      <article
        className={`mx-auto w-full ${canEdit ? 'pb-28' : ''}`}
        style={{ maxWidth: 'var(--cms-content-width)' }}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--cms-muted)]">
          <div className="flex items-center gap-2">
            <Link to="/" className="hover:underline">
              ← All posts
            </Link>
            {isAdmin && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                  showEditMarks
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'bg-neutral-100 text-neutral-600 ring-1 ring-neutral-200'
                }`}
              >
                {showEditMarks
                  ? '✦ Editing marks active — click any highlighted element'
                  : 'Hold ⌥ Option or Ctrl + click any element to edit'}
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="flex items-center gap-3">
              <Link
                to="/edit/$collection/$id"
                params={{ collection: 'post', id }}
                className="hover:underline"
              >
                Open in admin →
              </Link>
            </div>
          )}
        </div>

        {/* 1. Post Title */}
        <EditablePostFieldWrapper
          canEdit={canEdit}
          showEditMarks={showEditMarks}
          label="Post Title"
          isSelected={selected?.field === 'title'}
          isChanged={isFieldChanged('title')}
          showInlineAi={showInlineAi}
          busy={busy}
          isDirty={str(draftDoc.title) !== str(doc.title)}
          onSelect={() => setSelected({ kind: 'field', field: 'title' })}
          onToggleInlineAi={() => setShowInlineAi((v) => !v)}
          onRunAi={(prompt) => void runAi(prompt)}
          onSave={() => void saveFieldDirect('title', str(draftDoc.title))}
          onCancel={() => {
            setDraftField('title', str(doc.title))
            setSelected(null)
          }}
          editor={
            <input
              autoFocus
              type="text"
              value={str(draftDoc.title)}
              onChange={(e) => setDraftField('title', e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void saveFieldDirect('title', str(draftDoc.title))
                }
                if (e.key === 'Escape') {
                  setDraftField('title', str(doc.title))
                  setSelected(null)
                }
              }}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-3xl font-bold leading-tight tracking-tight focus:border-indigo-500 focus:outline-none sm:text-4xl"
              style={{
                color: 'var(--cms-heading)',
                fontFamily: 'var(--cms-font-heading)',
              }}
            />
          }
        >
          <h1
            className="text-4xl font-bold leading-tight tracking-tight"
            style={{
              color: 'var(--cms-heading)',
              fontFamily: 'var(--cms-font-heading)',
            }}
          >
            {str(activeDoc.title)}
            {!activeDoc.published && (
              <span className="ml-2 align-middle text-sm font-medium text-[var(--cms-muted)]">
                · draft
              </span>
            )}
          </h1>
        </EditablePostFieldWrapper>

        {/* 2. Author */}
        {(str(activeDoc.author) ||
          showEditMarks ||
          selected?.field === 'author') && (
          <div className="mt-3">
            <EditablePostFieldWrapper
              canEdit={canEdit}
              showEditMarks={showEditMarks}
              label="Author"
              isSelected={selected?.field === 'author'}
              isChanged={isFieldChanged('author')}
              showInlineAi={showInlineAi}
              busy={busy}
              isDirty={str(draftDoc.author) !== str(doc.author)}
              onSelect={() => setSelected({ kind: 'field', field: 'author' })}
              onToggleInlineAi={() => setShowInlineAi((v) => !v)}
              onRunAi={(prompt) => void runAi(prompt)}
              onSave={() =>
                void saveFieldDirect('author', str(draftDoc.author))
              }
              onCancel={() => {
                setDraftField('author', str(doc.author))
                setSelected(null)
              }}
              editor={
                <input
                  autoFocus
                  type="text"
                  value={str(draftDoc.author)}
                  onChange={(e) => setDraftField('author', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void saveFieldDirect('author', str(draftDoc.author))
                    }
                  }}
                  placeholder="Author name…"
                  className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
                />
              }
            >
              <p className="text-sm uppercase tracking-wide text-[var(--cms-muted)]">
                {str(activeDoc.author) ? (
                  `By ${str(activeDoc.author)}`
                ) : (
                  <span className="italic opacity-50">+ Add author</span>
                )}
              </p>
            </EditablePostFieldWrapper>
          </div>
        )}

        {/* 3. Excerpt */}
        {(str(activeDoc.excerpt) ||
          showEditMarks ||
          selected?.field === 'excerpt') && (
          <div className="mt-4">
            <EditablePostFieldWrapper
              canEdit={canEdit}
              showEditMarks={showEditMarks}
              label="Excerpt (Markdown)"
              isSelected={selected?.field === 'excerpt'}
              isChanged={isFieldChanged('excerpt')}
              showInlineAi={showInlineAi}
              busy={busy}
              isDirty={str(draftDoc.excerpt) !== str(doc.excerpt)}
              onSelect={() => setSelected({ kind: 'field', field: 'excerpt' })}
              onToggleInlineAi={() => setShowInlineAi((v) => !v)}
              onRunAi={(prompt) => void runAi(prompt)}
              onSave={() =>
                void saveFieldDirect('excerpt', str(draftDoc.excerpt))
              }
              onCancel={() => {
                setDraftField('excerpt', str(doc.excerpt))
                setSelected(null)
              }}
              editor={
                <MarkdownEditor
                  value={str(draftDoc.excerpt)}
                  onChange={(val) => setDraftField('excerpt', val)}
                  label="Post Excerpt"
                  fieldName="excerpt"
                  contextTitle={str(activeDoc.title)}
                  rows={8}
                  defaultMode="split"
                  onSave={async (finalExcerpt) => {
                    setDraftField('excerpt', finalExcerpt)
                    await saveFieldDirect('excerpt', finalExcerpt)
                  }}
                  onCancel={() => {
                    setDraftField('excerpt', str(doc.excerpt))
                    setSelected(null)
                  }}
                  saving={busy === 'save'}
                  changed={isFieldChanged('excerpt')}
                  autoFocus
                />
              }
            >
              {str(activeDoc.excerpt) ? (
                <div className="prose-cms text-lg text-[var(--cms-muted)]">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {str(activeDoc.excerpt)}
                  </ReactMarkdown>
                </div>
              ) : (
                <p className="text-lg italic opacity-50 text-[var(--cms-muted)]">
                  + Add excerpt
                </p>
              )}
            </EditablePostFieldWrapper>
          </div>
        )}

        {/* 4. Featured Image (hero) */}
        {(hero || showEditMarks || selected?.field === 'hero') && (
          <div className="mt-8">
            <EditablePostFieldWrapper
              canEdit={canEdit}
              showEditMarks={showEditMarks}
              label="Featured Image"
              isSelected={selected?.field === 'hero'}
              isChanged={isFieldChanged('hero')}
              showInlineAi={showInlineAi}
              busy={busy}
              isDirty={str(draftDoc.hero) !== str(doc.hero)}
              onSelect={() => setSelected({ kind: 'field', field: 'hero' })}
              onToggleInlineAi={() => setShowInlineAi((v) => !v)}
              onRunAi={(prompt) => void runAi(prompt)}
              onSave={() => void saveFieldDirect('hero', str(draftDoc.hero))}
              onCancel={() => {
                setDraftField('hero', str(doc.hero))
                setSelected(null)
              }}
              editor={
                <InlineImageControl
                  label="Featured Image"
                  value={str(draftDoc.hero)}
                  onChange={(url) => setDraftField('hero', url)}
                />
              }
            >
              {hero ? (
                <MediaImg
                  src={hero}
                  className="aspect-[2/1] w-full object-cover"
                  style={{ borderRadius: 'var(--cms-radius)' }}
                />
              ) : (
                <div className="rounded-lg border border-dashed border-[var(--cms-border)] py-6 text-center text-xs text-[var(--cms-muted)]">
                  {hasImageAi
                    ? '+ Click to add or generate a featured image'
                    : '+ Click to add or upload a featured image'}
                </div>
              )}
            </EditablePostFieldWrapper>
          </div>
        )}

        {/* 5. Post Body (Full Markdown Editor!) */}
        {(str(activeDoc.body) ||
          showEditMarks ||
          selected?.field === 'body') && (
          <div className="mt-8">
            <EditablePostFieldWrapper
              canEdit={canEdit}
              showEditMarks={showEditMarks}
              label="Post Body (Markdown)"
              isSelected={selected?.field === 'body'}
              isChanged={isFieldChanged('body')}
              showInlineAi={showInlineAi}
              busy={busy}
              isDirty={str(draftDoc.body) !== str(doc.body)}
              onSelect={() => setSelected({ kind: 'field', field: 'body' })}
              onToggleInlineAi={() => setShowInlineAi((v) => !v)}
              onRunAi={(prompt) => void runAi(prompt)}
              onSave={() => void saveFieldDirect('body', str(draftDoc.body))}
              onCancel={() => {
                setDraftField('body', str(doc.body))
                setSelected(null)
              }}
              editor={
                <MarkdownEditor
                  value={str(draftDoc.body)}
                  onChange={(val) => setDraftField('body', val)}
                  label="Post Body"
                  fieldName="body"
                  contextTitle={str(activeDoc.title)}
                  rows={14}
                  defaultMode="split"
                  onSave={async (finalBody) => {
                    setDraftField('body', finalBody)
                    await saveFieldDirect('body', finalBody)
                  }}
                  onCancel={() => {
                    setDraftField('body', str(doc.body))
                    setSelected(null)
                  }}
                  saving={busy === 'save'}
                  changed={isFieldChanged('body')}
                  autoFocus
                />
              }
            >
              <div className="prose-cms">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {str(activeDoc.body) ||
                    '*Click to write post body in Markdown…*'}
                </ReactMarkdown>
              </div>
            </EditablePostFieldWrapper>
          </div>
        )}
      </article>

      {isAdmin && hasTextAi && (
        <BottomOnPageAiBar
          selectedLabel={selectedLabel}
          onClearSelection={() => setSelected(null)}
          hasProposal={hasProposal}
          busy={busy}
          error={error}
          instruction={instruction}
          onChangeInstruction={setInstruction}
          onSubmitAi={() => void runAi()}
          onApprove={() => void onApproveProposal()}
          onReject={onRejectProposal}
          defaultPlaceholder="Hold ⌥ Option or Ctrl + click any element above, or ask AI to edit this post…"
        />
      )}
    </>
  )
}

/* ========================================================================== */
/* 4. SHARED BUILDING BLOCKS (Field wrapper, AI bars, Image control, Picker)  */
/* ========================================================================== */

function EditablePostFieldWrapper({
  canEdit,
  showEditMarks,
  label,
  isSelected,
  isChanged,
  showInlineAi,
  busy,
  isDirty,
  onSelect,
  onToggleInlineAi,
  onRunAi,
  onSave,
  onCancel,
  editor,
  children,
}: {
  canEdit: boolean
  showEditMarks: boolean
  label: string
  isSelected: boolean
  isChanged: boolean
  showInlineAi: boolean
  busy: null | 'ai' | 'save'
  isDirty: boolean
  onSelect: () => void
  onToggleInlineAi: () => void
  onRunAi: (prompt: string) => void
  onSave: () => void
  onCancel: () => void
  editor: React.ReactNode
  children: React.ReactNode
}) {
  const { ai } = useCmsAuth()
  const hasTextAi = Boolean(ai?.text)
  if (!canEdit) return <>{children}</>

  return (
    <div
      onClick={(e) => {
        if (!isSelected && (e.ctrlKey || e.altKey || showEditMarks)) {
          e.preventDefault()
          e.stopPropagation()
          onSelect()
        }
      }}
      onContextMenu={(e) => {
        if (!isSelected && e.ctrlKey) {
          e.preventDefault()
          e.stopPropagation()
          onSelect()
        }
      }}
      className={`group relative rounded-xl transition-all ${
        isSelected
          ? 'bg-[var(--cms-surface)] p-3.5 ring-2 ring-[var(--cms-accent)] shadow-md'
          : isChanged
            ? 'rounded-xl p-2 ring-2 ring-[var(--cms-accent)] ring-offset-4'
            : showEditMarks
              ? 'cursor-pointer rounded-lg p-1.5 -mx-1.5 ring-2 ring-dashed ring-[var(--cms-accent)]/60 hover:ring-[var(--cms-accent)]'
              : ''
      }`}
    >
      {!isSelected && (showEditMarks || isChanged) && (
        <span className="pointer-events-none absolute -top-2.5 right-2 z-10 rounded-full bg-[var(--cms-accent)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--cms-accent-fg)] shadow-2xs">
          {isChanged ? `✨ AI Proposed ${label}` : `✎ ${label} · Click to edit`}
        </span>
      )}

      {isSelected ? (
        <div className="space-y-2.5" onClick={(e) => e.stopPropagation()}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2">
            <div className="flex items-center gap-2">
              <span className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                ✦ Selected: {label}
              </span>
              {isChanged && (
                <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  AI Proposed
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {hasTextAi && (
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
              )}
              <button
                type="button"
                disabled={busy !== null || (!isDirty && !isChanged)}
                onClick={onSave}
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

          {hasTextAi && showInlineAi && (
            <InlineObjectAiBar
              targetLabel={label}
              placeholder={`Ask AI to edit ${label.toLowerCase()}…`}
              busy={busy === 'ai'}
              onSubmit={onRunAi}
            />
          )}

          {editor}
        </div>
      ) : (
        children
      )}
    </div>
  )
}

function InlineObjectAiBar({
  targetLabel,
  placeholder,
  busy,
  onSubmit,
}: {
  targetLabel: string
  placeholder: string
  busy: boolean
  onSubmit: (prompt: string) => void
}) {
  const [prompt, setPrompt] = useState('')
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/80 p-2">
      <span className="text-xs font-medium text-indigo-900">
        ✨ AI → {targetLabel}:
      </span>
      <input
        autoFocus
        type="text"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && prompt.trim()) {
            e.preventDefault()
            onSubmit(prompt)
            setPrompt('')
          }
        }}
        placeholder={placeholder}
        className="flex-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-indigo-500 focus:outline-none"
      />
      <button
        type="button"
        disabled={busy || !prompt.trim()}
        onClick={() => {
          onSubmit(prompt)
          setPrompt('')
        }}
        className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
      >
        {busy ? 'Thinking…' : 'Apply AI'}
      </button>
    </div>
  )
}

function BottomOnPageAiBar({
  selectedLabel,
  onClearSelection,
  hasProposal,
  busy,
  error,
  instruction,
  onChangeInstruction,
  onSubmitAi,
  onApprove,
  onReject,
  defaultPlaceholder,
}: {
  selectedLabel: string | null
  onClearSelection: () => void
  hasProposal: boolean
  busy: null | 'ai' | 'save'
  error: string | null
  instruction: string
  onChangeInstruction: (v: string) => void
  onSubmitAi: () => void
  onApprove: () => void
  onReject: () => void
  defaultPlaceholder: string
}) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--cms-border)] bg-[var(--cms-surface)]/95 shadow-lg backdrop-blur">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 px-6 py-3">
        {hasProposal ? (
          <>
            <span className="flex-1 text-sm font-medium text-[var(--cms-accent)]">
              ✨ Proposed AI changes shown on the page — approve to publish or
              reject.
            </span>
            <button
              type="button"
              onClick={onApprove}
              disabled={busy !== null}
              className="rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-40"
            >
              {busy === 'save' ? 'Saving…' : 'Approve & publish'}
            </button>
            <button
              type="button"
              onClick={onReject}
              disabled={busy !== null}
              className="rounded-md px-4 py-2 text-sm font-medium text-[var(--cms-fg)] ring-1 ring-[var(--cms-border)] hover:bg-neutral-100"
            >
              Reject
            </button>
          </>
        ) : (
          <>
            {/* Target Scope Chip */}
            {selectedLabel ? (
              <span className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1 text-xs font-semibold text-white shadow-2xs">
                <span>✦ {selectedLabel}</span>
                <button
                  type="button"
                  title="Clear selection and target entire page"
                  onClick={onClearSelection}
                  className="ml-0.5 rounded-full px-1 hover:bg-white/20"
                >
                  ✕
                </button>
              </span>
            ) : (
              <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-200">
                Target: Entire page
              </span>
            )}

            <input
              value={instruction}
              onChange={(e) => onChangeInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  onSubmitAi()
                }
              }}
              placeholder={
                selectedLabel
                  ? `Ask AI to edit ${selectedLabel} — e.g. “make it more engaging”`
                  : defaultPlaceholder
              }
              className="flex-1 rounded-md border border-[var(--cms-border)] bg-[var(--cms-surface)] px-3 py-2 text-sm text-[var(--cms-fg)] focus:border-[var(--cms-accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={onSubmitAi}
              disabled={busy !== null || instruction.trim() === ''}
              className="rounded-md px-4 py-2 text-sm font-medium disabled:opacity-40"
              style={{
                background: 'var(--cms-accent)',
                color: 'var(--cms-accent-fg)',
              }}
            >
              {busy === 'ai'
                ? 'Editing…'
                : selectedLabel
                  ? `Edit ${selectedLabel}`
                  : 'Edit with AI'}
            </button>
          </>
        )}
      </div>
      {error && (
        <p className="mx-auto max-w-4xl px-6 pb-2 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}

function InlineImageControl({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (url: string) => void
}) {
  const { ai } = useCmsAuth()
  const hasImageAi = Boolean(ai?.image)
  const fileRef = useRef<HTMLInputElement>(null)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState<null | 'upload' | 'ai'>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleUpload(file: File) {
    setBusy('upload')
    setError(null)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      const { url } = await uploadImage({ data: { dataUrl } })
      onChange(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.')
    } finally {
      setBusy(null)
    }
  }

  async function handleAiImage() {
    if (!prompt.trim()) return
    setBusy('ai')
    setError(null)
    try {
      const { url } = await aiImage({
        data: { instruction: prompt, src: value || undefined },
      })
      onChange(url)
      setPrompt('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Image AI failed.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-neutral-900">
      <div className="flex flex-wrap items-center gap-3">
        {value && (
          <MediaImg
            src={value}
            className="h-16 w-24 shrink-0 rounded object-cover ring-1 ring-neutral-200"
          />
        )}
        <div className="flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-neutral-700">
              {label}
            </span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => fileRef.current?.click()}
              className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-40"
            >
              {busy === 'upload' ? 'Uploading…' : 'Upload image'}
            </button>
            {value && (
              <button
                type="button"
                onClick={() => onChange('')}
                className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-100"
              >
                Remove
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleUpload(file)
                e.target.value = ''
              }}
            />
          </div>
          {hasImageAi && (
            <div className="flex gap-2">
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleAiImage()
                  }
                }}
                placeholder={
                  value
                    ? 'Edit image with AI, e.g. "warm sunset lighting"'
                    : 'Generate image with AI, e.g. "modern minimalist workspace"'
                }
                className="flex-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs text-neutral-900"
              />
              <button
                type="button"
                disabled={busy !== null || !prompt.trim()}
                onClick={() => void handleAiImage()}
                className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                {busy === 'ai'
                  ? 'Generating…'
                  : value
                    ? '✨ Edit image'
                    : '✨ Generate image'}
              </button>
            </div>
          )}
        </div>
      </div>
      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
    </div>
  )
}

function AddBlockPicker({
  onPick,
  onClose,
}: {
  onPick: (type: string) => void
  onClose: () => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5">
      <span className="text-xs font-medium text-indigo-900">Insert block:</span>
      {blockTypes().map((bt) => (
        <button
          key={bt.type}
          type="button"
          onClick={() => onPick(bt.type)}
          className="rounded-md bg-white px-3 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-600 hover:text-white"
        >
          + {bt.label}
        </button>
      ))}
      <button
        type="button"
        onClick={onClose}
        className="ml-1 text-xs text-neutral-500 hover:text-neutral-800"
      >
        Cancel
      </button>
    </div>
  )
}
