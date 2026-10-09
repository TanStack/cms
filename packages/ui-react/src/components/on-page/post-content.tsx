/** On-page editing for Posts: per-field selection, inline edits, markdown body, AI. */
import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Link, useRouter } from '@tanstack/react-router'
import { adminPath } from '@tanstack/cms-core'
import {
  aiImage,
  editFieldWithAi,
  proposeEdit,
  saveDoc,
} from '@tanstack/cms-api/start'
import { MediaImg } from '../../lib/media-img'
import { useCan, useCmsAuth } from '../../lib/auth'
import { MarkdownEditor } from '../markdown-editor'
import type { Doc } from '@tanstack/cms-core'
import {
  BottomOnPageAiBar,
  InlineImageControl,
  InlineObjectAiBar,
  str,
  useEditModifierHeld,
} from './shared'
import type { SelectedPostObject } from './shared'

export function InteractivePostContent({
  id,
  doc,
  collection = 'post',
}: {
  id: string
  doc: Doc
  collection?: string
}) {
  const { ai } = useCmsAuth()
  const canWrite = useCan('update', collection)
  const canUseAgent = useCan('agent.use')
  const hasTextAi = Boolean(ai?.text)
  const hasImageAi = Boolean(ai?.image)
  const router = useRouter()

  const [selected, setSelected] = useState<SelectedPostObject>(null)
  const modifierHeld = useEditModifierHeld(canWrite)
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

  const canEdit = canWrite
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
      await saveDoc({
        data: { collection, id, doc: nextDoc, publish: true },
      })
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
            collection,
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
      await saveDoc({
        data: { collection, id, doc: proposedDoc, publish: true },
      })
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
            {canWrite && (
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
