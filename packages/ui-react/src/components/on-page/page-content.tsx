/** On-page editing for Pages: title and block-level selection, inline edits, reordering, AI. */
import { useEffect, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import {
  adminPath,
  blockTypeMap,
  blockTypes,
  canWriteField,
  emptyBlock,
  getBlocksField,
  getCmsConfig,
} from '@tanstack/cms-core'
import {
  editBlockWithAi,
  editFieldWithAi,
  editPageBlocks,
  saveDoc,
  savePageBlocks,
} from '@tanstack/cms-api/start'
import { useCan, useCmsAuth } from '../../lib/auth'
import { BlockView } from '../blocks-view'
import type { CmsRenderers } from '../../lib/renderers'
import { SelectedBlockEditor } from './selected-block-editor'
import type { Block, Collection, Doc } from '@tanstack/cms-core'
import {
  AddBlockPicker,
  BottomOnPageAiBar,
  InlineObjectAiBar,
  str,
  useEditModifierHeld,
} from './shared'
import type { SelectedPageObject } from './shared'

export function InteractivePageContent({
  id,
  doc,
  collection = 'page',
  renderers,
}: {
  id: string
  doc: Doc
  collection?: string
  /** Block renderers to use over the bound ones and the built-ins (see `BlocksView`). */
  renderers?: CmsRenderers
}) {
  const session = useCmsAuth()
  const { ai } = session
  const canWrite = useCan('update', collection, doc)
  const canUseAgent = useCan('agent.use')
  const hasTextAi = Boolean(ai?.text)
  const router = useRouter()

  let collectionDef: Collection | undefined
  try {
    collectionDef = getCmsConfig().collections[collection]
  } catch {
    collectionDef = undefined
  }
  const titleField = collectionDef?.titleField ?? 'title'
  const blocksField =
    (collectionDef && getBlocksField(collectionDef)) ?? 'blocks'
  const titleFieldDef = collectionDef?.fields.find((f) => f.name === titleField)
  const blocksFieldDef = collectionDef?.fields.find(
    (f) => f.name === blocksField,
  )
  const canEditTitle =
    canWrite && (!titleFieldDef || canWriteField(titleFieldDef, session, doc))
  const canEditBlocks =
    canWrite && (!blocksFieldDef || canWriteField(blocksFieldDef, session, doc))
  const currentBlocks = Array.isArray(doc[blocksField])
    ? (doc[blocksField] as Array<Block>)
    : []
  const currentTitle = str(doc[titleField])
  const shouldPublish = doc.published === true

  // Selection state
  const [selected, setSelected] = useState<SelectedPageObject>(null)
  const modifierHeld = useEditModifierHeld(canWrite)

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

  const canEdit = canEditBlocks
  const showEditMarks = canWrite && modifierHeld
  const activeBlocks = (canEdit ? proposedBlocks : null) ?? currentBlocks
  const activeTitle = (canEditTitle ? proposedTitle : null) ?? currentTitle
  const hasProposal =
    canWrite && (proposedBlocks !== null || proposedTitle !== null)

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
          doc: {
            ...doc,
            [titleField]: nextTitle,
            [blocksField]: activeBlocks,
          },
          publish: shouldPublish,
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
            fieldName: titleField,
            fieldLabel: titleFieldDef?.label ?? 'Page Title',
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
            [titleField]: proposedTitle ?? currentTitle,
            [blocksField]: proposedBlocks ?? currentBlocks,
          },
          publish: shouldPublish,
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
          {canWrite && (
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
        {canWrite && (
          <div className="flex items-center gap-3">
            <Link
              to={adminPath('/edit/$collection/$id')}
              params={{ collection, id }}
              className="hover:underline"
            >
              Open in admin →
            </Link>
          </div>
        )}
      </div>

      {/* Page Title Object */}
      {(activeTitle ||
        (canEditTitle && showEditMarks) ||
        selected?.kind === 'title') && (
        <div className="mb-6">
          {canEditTitle ? (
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
                <BlockView block={block} renderers={renderers} />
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
                    renderers={renderers}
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
      {canWrite && canUseAgent && hasTextAi && (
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
