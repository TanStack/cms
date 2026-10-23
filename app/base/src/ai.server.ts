import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'

const names = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'BASE_AI_PROVIDER',
  'BASE_AI_MODEL',
] as const
/** Read only AI settings; app files override repo files, explicit env wins (even empty). */
export function aiSettings(
  options: {
    cwd?: string
    environment?: Record<string, string | undefined>
  } = {},
) {
  const cwd = options.cwd ?? process.cwd()
  const environment = options.environment ?? process.env
  const values: Record<string, string> = {}
  for (const directory of [resolve(cwd, '../..'), cwd]) {
    for (const file of ['.env', '.env.local']) {
      try {
        const parsed = parseEnv(readFileSync(resolve(directory, file), 'utf8'))
        for (const name of names)
          if (parsed[name] !== undefined) values[name] = parsed[name]
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }
  for (const name of names)
    if (environment[name] !== undefined) values[name] = environment[name]!
  const provider =
    values.BASE_AI_PROVIDER ||
    (values.ANTHROPIC_API_KEY?.trim()
      ? 'anthropic'
      : values.OPENAI_API_KEY?.trim()
        ? 'openai'
        : null)
  if (provider && provider !== 'anthropic' && provider !== 'openai')
    throw new Error('BASE_AI_PROVIDER must be anthropic or openai.')
  return {
    provider,
    model:
      values.BASE_AI_MODEL ||
      (provider === 'anthropic' ? 'claude-sonnet-4-6' : 'gpt-5.2'),
    apiKey: (provider === 'anthropic'
      ? values.ANTHROPIC_API_KEY
      : values.OPENAI_API_KEY
    )?.trim(),
  }
}
export async function textAdapter() {
  const settings = aiSettings()
  if (!settings.provider || !settings.apiKey) return null
  if (settings.provider === 'anthropic') {
    const { createAnthropicChat, ANTHROPIC_MODELS } =
      await import('@tanstack/ai-anthropic')
    const model = settings.model as (typeof ANTHROPIC_MODELS)[number]
    if (!ANTHROPIC_MODELS.includes(model))
      throw new Error(
        'BASE_AI_MODEL is not supported by the installed Anthropic adapter.',
      )
    return createAnthropicChat(model, settings.apiKey)
  }
  const { createOpenaiChat, OPENAI_CHAT_MODELS } =
    await import('@tanstack/ai-openai')
  const model = settings.model as (typeof OPENAI_CHAT_MODELS)[number]
  if (!OPENAI_CHAT_MODELS.includes(model))
    throw new Error(
      'BASE_AI_MODEL is not supported by the installed OpenAI adapter.',
    )
  return createOpenaiChat(model, settings.apiKey)
}
