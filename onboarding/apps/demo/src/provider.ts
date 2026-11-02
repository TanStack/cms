import { createScriptedOnboardingProvider } from '@tanstack/onboarding-ai'

/**
 * Demo provider — no API keys. Parses casual interest phrases and drives
 * system tools the same way a real LLM adapter would.
 */
export const demoProvider = createScriptedOnboardingProvider([
  {
    match: /interest[s]?\s*(are|:)?\s*(.+)$/i,
    reply: 'Logged those interests. You can continue when you are ready.',
    toolCalls: [
      {
        name: 'set_field',
        arguments: {
          path: 'interests',
          value: '__PARSE_INTERESTS__',
        },
      },
    ],
  },
  {
    match: /i (?:like|love|enjoy)\s+(.+)/i,
    reply: 'Nice — I saved that under your interests.',
    toolCalls: [
      {
        name: 'set_field',
        arguments: {
          path: 'interests',
          value: '__PARSE_LIKE__',
        },
      },
      { name: 'validate', arguments: { namespace: 'interests' } },
    ],
  },
  {
    match: /done|continue|next/i,
    reply: 'Advancing when this step validates.',
    toolCalls: [
      { name: 'validate', arguments: {} },
      { name: 'advance_step', arguments: {} },
    ],
  },
])

/** Wrap scripted provider so regex captures become real interest arrays. */
export function createDemoProvider() {
  return {
    async generate(input: Parameters<typeof demoProvider.generate>[0]) {
      const lastUser = [...input.messages]
        .reverse()
        .find((m) => m.role === 'user')
      const text = lastUser?.content ?? ''
      const base = await demoProvider.generate(input)
      if (!base.toolCalls?.length) return base

      const like = text.match(/i (?:like|love|enjoy)\s+(.+)/i)
      const listed = text.match(/interest[s]?\s*(are|:)?\s*(.+)$/i)
      const raw = like?.[1] ?? listed?.[2]
      const interests = raw
        ? raw
            .split(/,| and /i)
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        : null

      return {
        ...base,
        toolCalls: base.toolCalls.map((call) => {
          if (
            call.name === 'set_field' &&
            call.arguments?.path === 'interests' &&
            interests
          ) {
            return {
              ...call,
              arguments: { path: 'interests', value: interests },
            }
          }
          return call
        }),
      }
    },
  }
}
