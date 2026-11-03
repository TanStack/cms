/**
 * Full-featured Markdown Editor used in both the CMS Admin Panel and On-Page
 * interactive editing (for `richText` blocks and post `body` / markdown fields).
 *
 * Includes:
 * - Formatting toolbar (headings, bold, italic, strikethrough, lists, task list,
 *   blockquote, inline/fenced code, link, image, GFM table, divider)
 * - Write / Split (side-by-side) / Preview modes with live `.prose-cms` rendering
 * - Keyboard shortcuts (Cmd/Ctrl+B, Cmd/Ctrl+I, Cmd/Ctrl+K, Cmd/Ctrl+Enter, Tab)
 * - Smart list continuation on Enter
 * - Built-in AI assistant to rewrite, expand, or format the markdown in place
 */
import { useRef, useState } from 'react'
import { editFieldWithAi } from '@tanstack/cms-api/start'
import { useCmsAuth } from '../lib/auth'
import { adminT } from '../lib/i18n'
import { Markdown } from '../lib/markdown'
import { MediaInsert } from './editor/media-insert'

export type MarkdownEditorMode = 'write' | 'split' | 'preview'

export interface MarkdownEditorProps {
  value: string
  onChange: (next: string) => void
  label?: string
  fieldName?: string
  contextTitle?: string
  rows?: number
  placeholder?: string
  defaultMode?: MarkdownEditorMode
  /** When used inline on a page, provides Save / Cancel buttons in the header/footer. */
  onSave?: (finalValue: string) => void | Promise<void>
  onCancel?: () => void
  saving?: boolean
  changed?: boolean
  autoFocus?: boolean
  /** Initially open the AI bar inside the markdown editor */
  initialShowAi?: boolean
  /** Show the "Insert media" control for embedding uploaded images and videos. */
  media?: boolean
}

const AI_QUICK_PROMPTS = [
  'markdown.prompt.clarity',
  'markdown.prompt.concise',
  'markdown.prompt.examples',
  'markdown.prompt.bullets',
  'markdown.prompt.table',
] as const

export function MarkdownEditor({
  value,
  onChange,
  label = adminT('markdown.label'),
  fieldName = 'markdown',
  contextTitle,
  rows = 10,
  placeholder = adminT('markdown.placeholder'),
  defaultMode = 'split',
  onSave,
  onCancel,
  saving = false,
  changed = false,
  autoFocus = false,
  initialShowAi = false,
  media = false,
}: MarkdownEditorProps) {
  const { ai } = useCmsAuth()
  const hasTextAi = Boolean(ai?.text)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [mode, setMode] = useState<MarkdownEditorMode>(defaultMode)
  const [showAi, setShowAi] = useState(initialShowAi)
  const [showMedia, setShowMedia] = useState(false)
  const [aiInstruction, setAiInstruction] = useState('')
  const [aiProposed, setAiProposed] = useState<string | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)

  const displayValue = aiProposed ?? value

  /** Wrap the current selection (or insert at cursor) and restore focus/selection. */
  function wrapSelection(
    prefix: string,
    suffix: string = prefix,
    defaultText = 'text',
  ) {
    const el = textareaRef.current
    if (!el) {
      onChange(`${value}${prefix}${defaultText}${suffix}`)
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const selected = value.slice(start, end)
    const replacement = selected || defaultText
    const next =
      value.slice(0, start) + prefix + replacement + suffix + value.slice(end)
    onChange(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(
        start + prefix.length,
        start + prefix.length + replacement.length,
      )
    })
  }

  /** Prefix the current line(s) with a markdown token (e.g. `## `, `- `, `> `). */
  function prefixLines(linePrefix: string) {
    const el = textareaRef.current
    if (!el) {
      onChange(
        `${value}${value.endsWith('\n') || !value ? '' : '\n'}${linePrefix}`,
      )
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const lineStart = value.lastIndexOf('\n', start - 1) + 1
    const selectedLines = value.slice(lineStart, end).split('\n')
    const updatedLines = selectedLines.map((line, i) => {
      if (linePrefix === '1. ')
        return `${i + 1}. ${line.replace(/^\d+\.\s+/, '')}`
      if (line.startsWith(linePrefix)) return line.slice(linePrefix.length)
      return `${linePrefix}${line.replace(/^(#{1,6}\s+|-\s+\[[ x]\]\s+|-\s+|>\s+)/, '')}`
    })
    const joined = updatedLines.join('\n')
    const next = value.slice(0, lineStart) + joined + value.slice(end)
    onChange(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(lineStart, lineStart + joined.length)
    })
  }

  /** Insert a block snippet at the cursor. */
  function insertBlock(snippet: string) {
    const el = textareaRef.current
    if (!el) {
      onChange(`${value}\n\n${snippet}\n`)
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const needsLeadingNewline = start > 0 && value[start - 1] !== '\n'
    const prefix = needsLeadingNewline ? '\n\n' : ''
    const next =
      value.slice(0, start) + prefix + snippet + '\n' + value.slice(end)
    onChange(next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + prefix.length + snippet.length
      el.setSelectionRange(pos, pos)
    })
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault()
      wrapSelection('**', '**', 'bold text')
      return
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault()
      wrapSelection('*', '*', 'italic text')
      return
    }
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      wrapSelection('[', '](https://example.com)', 'link text')
      return
    }
    if (mod && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
      if (onSave) {
        e.preventDefault()
        void onSave(displayValue)
        return
      }
    }
    if (e.key === 'Escape' && onCancel) {
      e.preventDefault()
      onCancel()
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      const el = e.currentTarget
      const start = el.selectionStart
      const end = el.selectionEnd
      const next = value.slice(0, start) + '  ' + value.slice(end)
      onChange(next)
      requestAnimationFrame(() => {
        el.setSelectionRange(start + 2, start + 2)
      })
      return
    }
    // Smart list continuation on Enter
    if (e.key === 'Enter' && !e.shiftKey && !mod) {
      const el = e.currentTarget
      const start = el.selectionStart
      const lineStart = value.lastIndexOf('\n', start - 1) + 1
      const currentLine = value.slice(lineStart, start)
      const listMatch = currentLine.match(
        /^(\s*(?:-\s+\[[ x]\]\s+|[-*]\s+|\d+\.\s+))(.*)$/,
      )
      if (listMatch) {
        const [, marker, content] = listMatch
        e.preventDefault()
        if (!content.trim()) {
          // Empty list item: exit list
          const next = value.slice(0, lineStart) + '\n' + value.slice(start)
          onChange(next)
          requestAnimationFrame(() => {
            el.setSelectionRange(lineStart + 1, lineStart + 1)
          })
        } else {
          // Continue list on next line
          const numMatch = marker.match(/^(\s*)(\d+)\.\s+$/)
          const nextMarker = numMatch
            ? `${numMatch[1]}${Number(numMatch[2]) + 1}. `
            : marker.replace(/\[x\]/i, '[ ]')
          const insert = `\n${nextMarker}`
          const next =
            value.slice(0, start) + insert + value.slice(el.selectionEnd)
          onChange(next)
          requestAnimationFrame(() => {
            const pos = start + insert.length
            el.setSelectionRange(pos, pos)
          })
        }
      }
    }
  }

  async function runAiEdit(instructionText?: string) {
    const prompt = (instructionText ?? aiInstruction).trim()
    if (!prompt) return
    setAiBusy(true)
    setAiError(null)
    try {
      const { value: nextVal } = await editFieldWithAi({
        data: {
          fieldName,
          fieldLabel: label,
          fieldType: 'textarea',
          currentValue: displayValue,
          instruction: prompt,
          contextTitle,
        },
      })
      setAiProposed(nextVal)
    } catch (e) {
      setAiError(e instanceof Error ? e.message : adminT('markdown.aiFailed'))
    } finally {
      setAiBusy(false)
    }
  }

  const wordCount = displayValue.trim()
    ? displayValue.trim().split(/\s+/).length
    : 0
  const lineCount = displayValue ? displayValue.split('\n').length : 1

  const borderRing = changed
    ? 'border-indigo-400 ring-2 ring-indigo-200'
    : aiProposed != null
      ? 'border-indigo-500 ring-2 ring-indigo-300'
      : 'border-neutral-300'

  return (
    <div
      className={`overflow-hidden rounded-lg border bg-white text-neutral-900 shadow-2xs ${borderRing}`}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          <ToolbarBtn
            title={adminT('markdown.h1')}
            onClick={() => prefixLines('# ')}
            disabled={mode === 'preview'}
          >
            H1
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.h2')}
            onClick={() => prefixLines('## ')}
            disabled={mode === 'preview'}
          >
            H2
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.h3')}
            onClick={() => prefixLines('### ')}
            disabled={mode === 'preview'}
          >
            H3
          </ToolbarBtn>
          <span className="mx-1 h-4 w-px bg-neutral-200" />
          <ToolbarBtn
            title={adminT('markdown.bold')}
            onClick={() => wrapSelection('**', '**', 'bold')}
            disabled={mode === 'preview'}
          >
            <strong>B</strong>
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.italic')}
            onClick={() => wrapSelection('*', '*', 'italic')}
            disabled={mode === 'preview'}
          >
            <em>I</em>
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.strike')}
            onClick={() => wrapSelection('~~', '~~', 'struck')}
            disabled={mode === 'preview'}
          >
            <span className="line-through">S</span>
          </ToolbarBtn>
          <span className="mx-1 h-4 w-px bg-neutral-200" />
          <ToolbarBtn
            title={adminT('markdown.bulletList')}
            onClick={() => prefixLines('- ')}
            disabled={mode === 'preview'}
          >
            {adminT('markdown.bulletListShort')}
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.numberedList')}
            onClick={() => prefixLines('1. ')}
            disabled={mode === 'preview'}
          >
            {adminT('markdown.numberedListShort')}
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.taskList')}
            onClick={() => prefixLines('- [ ] ')}
            disabled={mode === 'preview'}
          >
            {adminT('markdown.taskListShort')}
          </ToolbarBtn>
          <span className="mx-1 h-4 w-px bg-neutral-200" />
          <ToolbarBtn
            title={adminT('markdown.quote')}
            onClick={() => prefixLines('> ')}
            disabled={mode === 'preview'}
          >
            {adminT('markdown.quoteShort')}
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.inlineCode')}
            onClick={() => wrapSelection('`', '`', 'code')}
            disabled={mode === 'preview'}
          >
            {'<>'}
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.codeBlock')}
            onClick={() => insertBlock('```ts\n// code here\n```')}
            disabled={mode === 'preview'}
          >
            {adminT('markdown.codeBlockShort')}
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.link')}
            onClick={() => wrapSelection('[', '](https://)', 'link text')}
            disabled={mode === 'preview'}
          >
            {adminT('markdown.linkShort')}
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.table')}
            onClick={() =>
              insertBlock(
                '| Column 1 | Column 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |',
              )
            }
            disabled={mode === 'preview'}
          >
            {adminT('markdown.tableShort')}
          </ToolbarBtn>
          <ToolbarBtn
            title={adminT('markdown.rule')}
            onClick={() => insertBlock('---')}
            disabled={mode === 'preview'}
          >
            ―
          </ToolbarBtn>
        </div>

        {/* Right side: Media + AI Toggle + Write / Split / Preview Switcher */}
        <div className="flex items-center gap-2">
          {media && (
            <button
              type="button"
              onClick={() => setShowMedia((v) => !v)}
              title={adminT('markdown.insertMedia')}
              aria-pressed={showMedia}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                showMedia
                  ? 'bg-neutral-900 text-white'
                  : 'bg-neutral-100 text-neutral-700 ring-1 ring-neutral-200 hover:bg-neutral-200'
              }`}
            >
              <span aria-hidden>🖼</span>
              <span>{adminT('markdown.media')}</span>
            </button>
          )}
          {hasTextAi && (
            <button
              type="button"
              onClick={() => setShowAi((v) => !v)}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                showAi || aiProposed != null
                  ? 'bg-indigo-600 text-white'
                  : 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100'
              }`}
            >
              <span>✨</span>
              <span>{adminT('markdown.aiAssist')}</span>
            </button>
          )}

          <div className="flex rounded-md border border-neutral-200 bg-white p-0.5 text-xs">
            {(['write', 'split', 'preview'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded px-2 py-0.5 font-medium capitalize transition-colors ${
                  mode === m
                    ? 'bg-neutral-900 text-white'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {adminT(`markdown.mode.${m}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Inline media picker inside the Markdown Editor */}
      {media && showMedia && (
        <MediaInsert
          onClose={() => setShowMedia(false)}
          onInsert={(markdown) => {
            if (mode === 'preview') setMode('split')
            insertBlock(markdown)
            setShowMedia(false)
          }}
        />
      )}

      {/* Inline AI Assistant Panel inside the Markdown Editor */}
      {hasTextAi && (showAi || aiProposed != null) && (
        <div className="border-b border-indigo-100 bg-indigo-50/70 px-3 py-2.5">
          {aiProposed != null ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-indigo-900">
                <span className="inline-block h-2 w-2 rounded-full bg-indigo-600" />
                <span>{adminT('markdown.previewingAi')}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onChange(aiProposed)
                    setAiProposed(null)
                    setAiInstruction('')
                  }}
                  className="rounded-md bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700"
                >
                  {adminT('markdown.approveAi')}
                </button>
                <button
                  type="button"
                  onClick={() => setAiProposed(null)}
                  className="rounded-md bg-white px-3 py-1 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
                >
                  {adminT('media.discard')}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex gap-2">
                <input
                  value={aiInstruction}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void runAiEdit()
                    }
                  }}
                  placeholder={adminT('markdown.aiPlaceholder', {
                    label: label.toLowerCase(),
                  })}
                  aria-label={adminT('markdown.aiPlaceholder', {
                    label: label.toLowerCase(),
                  })}
                  className="flex-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void runAiEdit()}
                  disabled={aiBusy || !aiInstruction.trim()}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
                >
                  {adminT(aiBusy ? 'markdown.writing' : 'markdown.rewrite')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-indigo-700/80">
                  {adminT('markdown.quickActions')}
                </span>
                {AI_QUICK_PROMPTS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    disabled={aiBusy}
                    onClick={() => {
                      const q = adminT(id)
                      setAiInstruction(q)
                      void runAiEdit(q)
                    }}
                    className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100 disabled:opacity-40"
                  >
                    {adminT(id)}
                  </button>
                ))}
              </div>
              {aiError && <p className="text-xs text-red-600">{aiError}</p>}
            </div>
          )}
        </div>
      )}

      {/* Editor / Preview Body */}
      <div
        className={
          mode === 'split'
            ? 'grid grid-cols-1 divide-y divide-neutral-200 md:grid-cols-2 md:divide-x md:divide-y-0'
            : 'block'
        }
      >
        {(mode === 'write' || mode === 'split') && (
          <div className="relative">
            <textarea
              ref={textareaRef}
              autoFocus={autoFocus}
              value={displayValue}
              onChange={(e) => {
                if (aiProposed != null) {
                  setAiProposed(e.target.value)
                } else {
                  onChange(e.target.value)
                }
              }}
              onKeyDown={handleKeyDown}
              rows={rows}
              placeholder={placeholder}
              aria-label={label}
              className="block w-full resize-y bg-white p-3.5 font-mono text-sm leading-relaxed text-neutral-900 focus:outline-none"
              style={{ minHeight: `${Math.max(rows * 1.5, 10)}rem` }}
            />
          </div>
        )}

        {(mode === 'preview' || mode === 'split') && (
          <div
            className="overflow-y-auto bg-neutral-50/40 p-4"
            style={{ minHeight: `${Math.max(rows * 1.5, 10)}rem` }}
          >
            {mode === 'split' && (
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                {adminT('markdown.livePreview')}
              </div>
            )}
            {displayValue.trim() ? (
              <div className="prose-cms max-w-none">
                <Markdown>{displayValue}</Markdown>
              </div>
            ) : (
              <p className="italic text-sm text-neutral-500">
                {adminT('markdown.nothingToPreview')}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer / Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 bg-neutral-50 px-3 py-1.5 text-[11px] text-neutral-500">
        <div className="flex items-center gap-3">
          <span>{adminT('markdown.words', { count: wordCount })}</span>
          <span>·</span>
          <span>{adminT('markdown.lines', { count: lineCount })}</span>
          <span>·</span>
          <span>
            {adminT('markdown.chars', { count: displayValue.length })}
          </span>
          <span className="hidden sm:inline text-neutral-500">
            · {adminT('markdown.gfmHint')}
          </span>
        </div>

        {(onSave || onCancel) && (
          <div className="flex items-center gap-2">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={saving}
                className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-100"
              >
                {adminT('editor.cancel')}
              </button>
            )}
            {onSave && (
              <button
                type="button"
                onClick={() => void onSave(displayValue)}
                disabled={saving}
                className="rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-40"
              >
                {adminT(saving ? 'markdown.saving' : 'markdown.save')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function ToolbarBtn({
  children,
  onClick,
  title,
  disabled,
}: {
  children: React.ReactNode
  onClick: () => void
  title: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 shadow-2xs transition-colors hover:border-neutral-300 hover:bg-neutral-100 disabled:opacity-30"
    >
      {children}
    </button>
  )
}
