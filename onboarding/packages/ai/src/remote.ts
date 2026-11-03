import { toOnboardingToolSpecs } from './tools'
import type { OnboardingToolSpec, ToolCall } from './tools'
import type { ChatMessage, OnboardingAiProvider } from './turn'

/** JSON-serializable payload a remote provider sends to the server. */
export type OnboardingGenerateRequest = {
  system: string
  messages: Array<ChatMessage>
  tools: Array<OnboardingToolSpec>
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | Array<JsonValue>
  | { [key: string]: JsonValue }

/**
 * JSON-typed result of one model round. Narrower than `OnboardingGenerateResult`
 * so server-function serializers (e.g. TanStack Start) accept it without casts.
 */
export type OnboardingGenerateResponse = {
  message: string
  toolCalls?: Array<{
    id?: string
    name: string
    arguments?: { [key: string]: JsonValue }
  }>
}

/**
 * Anything that answers one model round: a TanStack Start server function,
 * a `fetch` wrapper, or `createTanstackAiOnboardingHandler(...)` in-process.
 */
export type OnboardingGenerateHandler = (
  request: OnboardingGenerateRequest,
  context?: { signal?: AbortSignal },
) => Promise<OnboardingGenerateResponse>

/**
 * Provider whose `generate()` round-trips to a remote handler. Tools still
 * execute locally against the wizard machine; only the model call is remote,
 * so API keys never reach the client.
 *
 * ```ts
 * const provider = createRemoteOnboardingProvider({
 *   call: (data, { signal }) => onboardingGenerate({ data, signal }),
 * })
 * ```
 */
export function createRemoteOnboardingProvider(options: {
  call: (
    request: OnboardingGenerateRequest,
    context: { signal?: AbortSignal },
  ) => Promise<OnboardingGenerateResponse>
}): OnboardingAiProvider {
  return {
    async generate({ system, messages, tools, signal }) {
      const response = await options.call(
        {
          system,
          messages: messages.filter((m) => m.role !== 'system'),
          tools: toOnboardingToolSpecs(tools),
        },
        { signal },
      )
      return parseOnboardingGenerateResponse(response)
    },
  }
}

const ROLES = new Set(['user', 'assistant', 'tool'])
const MAX_MESSAGES = 200
const MAX_TOOLS = 64
const MAX_CHARS = 200_000

function fail(message: string): never {
  throw new Error(`Invalid onboarding generate request: ${message}`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseToolCall(value: unknown): ToolCall {
  if (!isRecord(value) || typeof value.name !== 'string') {
    fail('tool call needs a name')
  }
  if (value.id !== undefined && typeof value.id !== 'string') {
    fail('tool call id must be a string')
  }
  if (value.arguments !== undefined && !isRecord(value.arguments)) {
    fail('tool call arguments must be an object')
  }
  return {
    ...(value.id ? { id: value.id } : {}),
    name: value.name,
    ...(value.arguments ? { arguments: value.arguments } : {}),
  }
}

function parseMessage(value: unknown): ChatMessage {
  if (!isRecord(value)) fail('message must be an object')
  if (typeof value.role !== 'string' || !ROLES.has(value.role)) {
    fail('message role must be user, assistant, or tool')
  }
  if (typeof value.content !== 'string') fail('message content must be text')
  const message: ChatMessage = {
    role: value.role as ChatMessage['role'],
    content: value.content,
  }
  if (typeof value.name === 'string') message.name = value.name
  if (typeof value.toolCallId === 'string') {
    message.toolCallId = value.toolCallId
  }
  if (value.toolCalls !== undefined) {
    if (!Array.isArray(value.toolCalls)) fail('toolCalls must be an array')
    message.toolCalls = value.toolCalls.map(parseToolCall)
  }
  return message
}

function parseToolSpec(value: unknown): OnboardingToolSpec {
  if (
    !isRecord(value) ||
    typeof value.name !== 'string' ||
    typeof value.description !== 'string' ||
    !isRecord(value.inputSchema)
  ) {
    fail('tool needs name, description, and an inputSchema object')
  }
  return {
    name: value.name,
    description: value.description,
    inputSchema: value.inputSchema,
  }
}

/**
 * Validate an untrusted request body. Drop-in for a Start server function's
 * `.validator()`, or call it at the top of any HTTP handler.
 */
export function parseOnboardingGenerateRequest(
  input: unknown,
): OnboardingGenerateRequest {
  if (!isRecord(input)) fail('expected an object')
  if (typeof input.system !== 'string') fail('system must be a string')
  if (!Array.isArray(input.messages)) fail('messages must be an array')
  if (!Array.isArray(input.tools)) fail('tools must be an array')
  if (input.messages.length > MAX_MESSAGES) fail('too many messages')
  if (input.tools.length > MAX_TOOLS) fail('too many tools')
  const request: OnboardingGenerateRequest = {
    system: input.system,
    messages: input.messages.map(parseMessage),
    tools: input.tools.map(parseToolSpec),
  }
  if (JSON.stringify(request).length > MAX_CHARS) fail('request too large')
  return request
}

/**
 * Normalize a model round (any provider's `generate()` result, or an untrusted
 * response body) into the JSON-typed wire shape.
 */
export function parseOnboardingGenerateResponse(
  value: unknown,
): OnboardingGenerateResponse {
  if (!isRecord(value) || typeof value.message !== 'string') {
    throw new Error('Remote onboarding provider returned no message')
  }
  const toolCalls = Array.isArray(value.toolCalls)
    ? (value.toolCalls.map(
        parseToolCall,
      ) as OnboardingGenerateResponse['toolCalls'])
    : undefined
  return {
    message: value.message,
    ...(toolCalls?.length ? { toolCalls } : {}),
  }
}
