'use client'

import { useState } from 'react'
import { runOnboardingTurn } from '@tanstack/onboarding-ai'
import type { ChatMessage, OnboardingAiProvider } from '@tanstack/onboarding-ai'
import type {
  ConversationStepDef,
  OnboardingMachine,
} from '@tanstack/onboarding-core'
import { OnboardingControl } from './controls'

export function OnboardingChatStep({
  step,
  machine,
  provider,
  adapter,
}: {
  step: ConversationStepDef
  machine: OnboardingMachine
  /** Scripted, custom, or `createRemoteOnboardingProvider` (live model via a server function). */
  provider?: OnboardingAiProvider
  /** Live `@tanstack/ai` text adapter. Server-only; in the browser use a remote provider. */
  adapter?: unknown
}) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [messages, setMessages] = useState<Array<ChatMessage>>([])
  // Tool calls/results stay in history so live models can pair them next turn.
  const visible = messages.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim(),
  )

  async function send() {
    const text = input.trim()
    if (!text || busy) return
    if (!provider && !adapter) {
      setError('Chat step needs a provider or TanStack AI adapter')
      return
    }
    setInput('')
    setBusy(true)
    setError(null)
    try {
      const turn = await runOnboardingTurn({
        machine,
        provider,
        adapter,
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
      setMessages(turn.messages)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chat turn failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="onboarding-chat-step"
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
      {step.controls?.map((controlId) => (
        <OnboardingControl key={controlId} id={controlId} machine={machine} />
      ))}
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
          className="secondary"
          disabled={busy || !machine.canAdvance()}
          onClick={() => void machine.next()}
        >
          Continue
        </button>
      </div>
      {error ? (
        <p role="alert" className="onboarding-error">
          {error}
        </p>
      ) : null}
    </section>
  )
}
