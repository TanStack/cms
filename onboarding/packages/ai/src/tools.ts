/**
 * Built-in system tools for conversational onboarding.
 * App tools must follow the same authoring shape — see onboarding/docs.
 */
export const ONBOARDING_SYSTEM_TOOLS = [
  'get_flow_state',
  'set_field',
  'validate',
  'advance_step',
  'go_back',
  'skip_optional_step',
  'complete_flow',
] as const

export type OnboardingSystemToolName = (typeof ONBOARDING_SYSTEM_TOOLS)[number]

export type OnboardingToolDef = {
  name: string
  description: string
  /** Placeholder for Standard Schema / JSON Schema parameters. */
  parameters?: unknown
}

export function systemToolCatalog(): Array<OnboardingToolDef> {
  return [
    {
      name: 'get_flow_state',
      description:
        'Return the current step, progress, collected values summary, and what is required next.',
    },
    {
      name: 'set_field',
      description: 'Set a form or control value by field path.',
      parameters: { path: 'string', value: 'unknown' },
    },
    {
      name: 'validate',
      description:
        'Validate the whole onboarding flow by default. Pass namespace to limit to canned section id(s).',
      parameters: {
        namespace: 'string | string[] | undefined',
      },
    },
    {
      name: 'advance_step',
      description:
        'Advance to the next step only when the current requirements are valid.',
    },
    {
      name: 'go_back',
      description: 'Go back one step in the wizard history.',
    },
    {
      name: 'skip_optional_step',
      description: 'Skip the current step when it is marked optional.',
    },
    {
      name: 'complete_flow',
      description:
        'Complete the flow when all required collections are satisfied.',
    },
  ]
}
