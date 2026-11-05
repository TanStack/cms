# Tool authoring guide

App tools should match the shape of **system tools** so
`@tanstack/onboarding-ai` can treat them uniformly. Controls and tools are
**instance-scoped**: there is no global registry — you pass them to the machine
(or the wizard) that should use them.

## System tools (v0)

| Name | Purpose |
| --- | --- |
| `get_flow_state` | Inspect step / progress / collected summary |
| `set_field` | Write a Form/control value |
| `validate` | Whole-flow validation by default; optional `namespace` |
| `advance_step` | Advance when valid |
| `go_back` | History back |
| `skip_optional_step` | Skip `optional` steps |
| `complete_flow` | Finish the flow |

`set_field` is constrained to the **writable paths declared by the flow**
(non-`readOnly` form field names, control paths, and conversation `collect`
object keys — see `writableFieldPaths`). Writes outside that set come back as a
failed tool result so the model can self-correct.

## App tool shape

```ts
import { createOnboardingMachine } from '@tanstack/onboarding-core'
import type {
  OnboardingControlDef,
  OnboardingToolDef,
} from '@tanstack/onboarding-core'
import { z } from 'zod'

export const teamPickerControl: OnboardingControlDef = {
  id: 'sports.teamPicker',
  schema: z.array(z.string()).min(1),
  tool: {
    name: 'set_favorite_teams',
    description: "Set the user's favorite teams from the allowed list",
    parameters: z.object({ teamIds: z.array(z.string()).min(1) }),
    execute: (args, ctx) => {
      ctx.setValue('teamIds', args.teamIds)
      return args
    },
  },
}

export const setInterestsTool: OnboardingToolDef = {
  name: 'set_interests',
  description: 'Set interests',
  parameters: z.object({ interests: z.array(z.string()).min(1) }),
  execute: (args, ctx) => {
    ctx.setValue('interests', args.interests)
    return args
  },
}

const machine = createOnboardingMachine(flow, {
  controls: [teamPickerControl], // a control's `tool` is auto-registered
  tools: [setInterestsTool],
})
```

`execute` gets `{ values, setValue, setValues }`. Write collected values through
`setValue` / `setValues`, because the return value is only reported back to the
model. `parameters` can be a Standard Schema (Zod 4, Valibot, ArkType) or plain
JSON Schema. When `parameters` is a Standard Schema, model-supplied arguments
are **validated before `execute` runs** — invalid args return a failed
`ToolResult` with issues instead of reaching your code. For remote providers the
schema is converted to JSON Schema in the browser.

## React control UI

Control UI components are instance-scoped too — pass them to the wizard keyed
by control id (or mount an `<OnboardingProvider controls={…}>`):

```tsx
<OnboardingWizard
  flow={flow}
  controls={{ 'sports.teamPicker': TeamPicker }}
  options={{ controls: [teamPickerControl], tools: [setInterestsTool] }}
/>
```

`TeamPicker` receives `ControlRenderProps`
(`{ id, value, onChange, machine, disabled }`).

## Prompt extension

```ts
defineOnboarding({
  systemPrompt: {
    prepend: 'Persona…',
    append: 'Domain glossary…',
  },
  // …
})
```

Apps **extend** the base prompt; they do not replace it in v0.
