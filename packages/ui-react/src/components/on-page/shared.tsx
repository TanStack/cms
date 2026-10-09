/** Shared building blocks for the on-page editors: modifier-key tracking, AI bars, image control, block picker. */
import { useEffect, useRef, useState } from 'react'
import { blockTypes } from '@tanstack/cms-core'
import { aiImage, uploadImage } from '@tanstack/cms-api/start'
import { MediaImg } from '../../lib/media-img'
import { useCmsAuth } from '../../lib/auth'

export const str = (v: unknown) => (typeof v === 'string' ? v : '')

export type SelectedPageObject =
  | { kind: 'title' }
  | { kind: 'block'; index: number; focusField?: string }
  | null

/** A selected field of a flat document, by field name. */
export type SelectedPostObject = {
  kind: 'field'
  field: string
} | null

/**
 * Tracks whether the user is holding the `Ctrl` or `Option` (`Alt`) key.
 * Editing marks and click-to-edit only activate while `Ctrl` or `Option` is
 * held, so normal clicks and site navigation work uninterrupted for admins.
 */
export function useEditModifierHeld(enabled: boolean): boolean {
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

export function InlineObjectAiBar({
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

export function BottomOnPageAiBar({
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

export function InlineImageControl({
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

export function AddBlockPicker({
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
