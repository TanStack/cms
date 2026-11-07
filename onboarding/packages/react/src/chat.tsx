'use client'

import { useState } from 'react'
import { useStore } from '@tanstack/react-store'
import { runOnboardingTurn } from '@tanstack/onboarding-ai'
import type { ChatMessage, OnboardingAiProvider } from '@tanstack/onboarding-ai'
import type {
  ConversationStepDef,
  OnboardingChatMessage,
  OnboardingMachine,
} from '@tanstack/onboarding-core'
import { OnboardingControl } from './controls'

const EMPTY_CHAT: Array<OnboardingChatMessage> = []

export function OnboardingChatStep({
  step,
  machine,
  provider,
  className,
}: {
  step: ConversationStepDef
  machine: OnboardingMachine
  /**
   * Scripted, custom, or `createRemoteOnboardingProvider` (live model via a
   * server function). Browser components never take a `@tanstack/ai` adapter —
   * that path stays server-side in the TanStack AI reference binding.
   */
  provider: OnboardingAiProvider
  /** Extra class on the chat step container. */
  className?: string
}) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The transcript lives on the machine (keyed by step id) so it survives
  // remounts/navigation and rides along in the persistence snapshot.
  const messages: Array<ChatMessage> = useStore(
    machine.store,
    (s) => s.chat[step.id] ?? EMPTY_CHAT,
  )
  // Tool calls/results stay in history so live models can pair them next turn.
  const visible = messages.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim(),
  )

  async function send() {
    const text = input.trim()
    if (!text || busy) return
    setInput('')
    setBusy(true)
    setError(null)
    try {
      const turn = await runOnboardingTurn({
        machine,
        provider,
        history: messages,
        userMessage: text,
        toolAllowlist: [
          'get_flow_state',
          'set_field',
          'validate',
          'advance_step',
          'go_back',
          'skip_optional_step',
          'complete_flow',
          ...(step.tools ?? []),
        ],
      })
      machine.setChatHistory(step.id, turn.messages)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chat turn failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className={
        className ? `onboarding-chat-step ${className}` : 'onboarding-chat-step'
      }
      aria-label={step.title ?? step.id}
    >
      {step.title ? <h2>{step.title}</h2> : null}
      {step.description ? <p>{step.description}</p> : null}
      <div className="onboarding-chat-log" role="log" aria-live="polite">
        {visible.length === 0 ? (
          <p className="onboarding-chat-empty">
            Say what you care about — I&apos;ll fill in this step.
          </p>
        ) : (
          visible.map((message, index) => (
            <div
              key={`${message.role}-${index}`}
              data-role={message.role}
              className={`onboarding-chat-bubble onboarding-chat-${message.role}`}
            >
              {message.content}
            </div>
          ))
        )}
      </div>
      {step.controls?.map((ref) => {
        // F6.6: an embedded control may declare its own value path.
        const id = typeof ref === 'string' ? ref : ref.control
        const path = typeof ref === 'string' ? undefined : ref.path
        return (
          <OnboardingControl
            key={id}
            id={id}
            path={path}
            machine={machine}
          />
        )
      })}
      <div className="onboarding-chat-composer">
        <input
          value={input}
          disabled={busy}
          placeholder="Type a reply…"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void send()
            }
          }}
        />
        <button
          type="button"
          disabled={busy || !input.trim()}
          onClick={() => void send()}
        >
          {busy ? 'Thinking…' : 'Send'}
        </button>
        <button
          type="button"
          className="onboarding-secondary"
          disabled={busy || !machine.canAdvance()}
          onClick={() => void machine.next()}
        >
          Continue
        </button>
      </div>
      {error ? (
        <p role="alert" className="onboarding-error onboarding-error-chat">
          {error}
        </p>
      ) : null}
    </section>
  )
}
